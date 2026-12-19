/*
  Editing overlay for the portfolio. Only the local editor server
  (editor_server.py) adds this script to the pages; it is never published.

  It finds every editable list through the data-list-path / data-item-type /
  data-item-index attributes that script.js puts on the page, and adds a drag
  handle, edit and delete buttons to each item, plus an "Add" button per list.
*/
"use strict";

(function () {
  const renderer = window.PortfolioRenderer;
  if (!renderer) {
    console.error("script.js must load before the editor.");
    return;
  }

  // Add "· Editor" to the browser tab's title so the editor tab is easy to tell apart from the live site.
  // script.js sets the title on every render, so watch for that and add it back each time.
  const EDITOR_TITLE_SUFFIX = " · Editor";
  function markTabAsEditor() {
    if (!document.title.endsWith(EDITOR_TITLE_SUFFIX)) document.title = document.title + EDITOR_TITLE_SUFFIX;
  }
  markTabAsEditor();
  new MutationObserver(markTabAsEditor).observe(document.head, { childList: true, subtree: true, characterData: true });

  const MAXIMUM_UPLOAD_BYTES = 10 * 1024 * 1024;

  const editorState = {
    workingContent: null,
    csrfToken: null,
    hasUnsavedChanges: false,
    isSaving: false,
    isDisconnected: false,
    isPublicView: false,
    isPublishing: false,
    publishButton: null,
    statusElement: null,
    saveButton: null,
    viewSwitch: null,
  };

  const PUBLIC_VIEW_STORAGE_KEY = "portfolio-editor-public-view";
  const EDITING_STATUS_MESSAGE = "Editing. Changes are saved only when you click Save.";

  /* ---------- What can be edited ---------- */

  const SECTION_TYPES = {
    entries: "Entries (positions, experience, awards, projects)",
    about: "Text with a list (like About Me)",
    news: "News / updates",
    tech: "Tech stack groups",
    courses: "Courses",
    page_link: "Link to the transcript or resume page",
    course_map: "Course map (colour-coded courses by term)",
  };

  const LINKABLE_PAGE_OPTIONS = [
    { value: "transcript", label: "Transcript page" },
    { value: "resume", label: "Resume page" },
  ];

  const RESERVED_SECTION_IDS = new Set(["landing", "menu", "content", "footer"]);

  const ITEM_SCHEMAS = {
    section: { label: "section" },
    link: {
      label: "link",
      fields: [
        { key: "label", label: "Label", required: true, hint: "e.g. Email, GitHub, LinkedIn, Resume (PDF)" },
        { key: "url", label: "Address", required: true, hint: "https://…, mailto:you@example.com, or a site file like files/resume.pdf" },
      ],
    },
    interest: { label: "interest", fields: [{ key: "text", label: "Interest", required: true }] },
    entry: {
      label: "entry",
      fields: [
        { key: "title", label: "Title", required: true },
        { key: "organization", label: "Organization / subtitle" },
        { key: "location", label: "Location" },
        { key: "dates", label: "Dates", hint: "e.g. Sep 2026 – Present" },
        { key: "description", label: "Description", type: "textarea", hint: "Leave a blank line between paragraphs." },
        { key: "bullets", label: "Bullet points (optional)", type: "lines", hint: "One bullet point per line." },
        { key: "link_url", label: "Link address (optional)" },
        { key: "link_label", label: "Link text (optional)", hint: "Leave empty to make the title itself the link." },
      ],
    },
    news: {
      label: "news item",
      addToStart: true,
      fields: [
        { key: "date", label: "Date", required: true, hint: "e.g. Nov 23, 2026" },
        { key: "text", label: "Text", type: "textarea", required: true },
        { key: "link_url", label: "Link address (optional)" },
        { key: "link_label", label: "Link text (optional)", hint: "Defaults to \"link\"." },
      ],
    },
    tech_group: {
      label: "tech group",
      fields: [
        { key: "category", label: "Category", required: true, hint: "e.g. Languages" },
        { key: "items", label: "Items", hint: "Separate with commas, e.g. Python, C++, JavaScript" },
      ],
    },
    course: {
      label: "course",
      fields: [
        { key: "code", label: "Course code", hint: "e.g. CSCI 1234" },
        { key: "title", label: "Course title", required: true },
        { key: "term", label: "Term", hint: "e.g. Fall 2026" },
        { key: "description", label: "Description (optional)", type: "textarea" },
      ],
    },
    transcript_term: {
      label: "term",
      createEmpty: () => ({ courses: [] }),
      fields: [
        { key: "term", label: "Term", required: true, hint: "e.g. Fall 2025" },
        { key: "term_gpa", label: "Term GPA (optional)" },
        { key: "standing", label: "Badge (optional)", hint: "e.g. President's List, In progress, Registered" },
      ],
    },
    transcript_group: {
      label: "school / group",
      createEmpty: () => ({ terms: [] }),
      fields: [
        { key: "title", label: "Heading", required: true, hint: "e.g. Your University, Transfer credits" },
        { key: "subtitle", label: "Subtitle (optional)", hint: "e.g. Honours BSc, Computer Science (Co-op)" },
        { key: "gpa", label: "Cumulative GPA (optional)", hint: "e.g. 4.25 / 4.30 — shown as \"cGPA 4.25 / 4.30\" beside the heading" },
      ],
    },
    course_map_row: {
      label: "term row",
      createEmpty: () => ({ courses: [] }),
      fields: [
        { key: "term", label: "Term", required: true, hint: "e.g. Fall 2026, Year 4 Winter, Transfer credits" },
        { key: "note", label: "Small note under the term (optional)" },
      ],
    },
    course_map_course: {
      label: "course",
      fields: [
        { key: "code", label: "Course code (optional)", hint: "e.g. CSCI 3240U" },
        { key: "title", label: "Course title", required: true },
        {
          key: "status",
          label: "Status (colour)",
          type: "select",
          options: [
            { value: "transfer", label: "Transfer credit (blue)" },
            { value: "complete", label: "Complete (green)" },
            { value: "in_progress", label: "In progress (purple)" },
            { value: "registered", label: "Registered (yellow)" },
            { value: "planned", label: "Planned (red)" },
          ],
        },
      ],
    },
    transcript_course: {
      label: "course",
      fields: [
        { key: "code", label: "Course code" },
        { key: "title", label: "Course title", required: true },
        { key: "credits", label: "Credits" },
        { key: "grade", label: "Grade" },
      ],
    },
    resume_section: {
      label: "resume section",
      createEmpty: () => ({ items: [] }),
      fields: [{ key: "title", label: "Section title", required: true, hint: "e.g. Education, Experience, Skills" }],
    },
    resume_entry: {
      label: "resume entry",
      fields: [
        { key: "title", label: "Title", required: true },
        { key: "organization", label: "Organization" },
        { key: "location", label: "Location" },
        { key: "dates", label: "Dates" },
        { key: "bullets", label: "Bullet points", type: "lines", hint: "One bullet point per line." },
        { key: "description", label: "Paragraph (optional)", type: "textarea" },
      ],
    },
  };

  const PROFILE_FIELDS = [
    { key: "name", label: "Name", required: true },
    { key: "role", label: "Role / title", hint: "e.g. Computer Science Student" },
    { key: "school", label: "School" },
    { key: "program", label: "Program" },
    { key: "specialization", label: "Specialization", hint: "e.g. Artificial Intelligence Specialization (leave empty to hide)" },
    { key: "expected_graduation", label: "Expected graduation", hint: "e.g. April 2028" },
    { key: "gpa", label: "GPA", hint: "e.g. 3.9 / 4.3 — leave empty to hide" },
    { key: "headshot_alt", label: "Photo description (for screen readers)", hint: "To change the photo itself, use \"Upload new photo\" under it." },
    { key: "share_description", label: "Link preview text", type: "textarea", hint: "One sentence shown under your name when the site's link is shared on LinkedIn, Discord, iMessage… Leave empty to use your role and school." },
    { key: "site_url", label: "Site address", hint: "Your live address, e.g. https://yourname.netlify.app. Needed for your photo to appear in link previews." },
  ];

  const TRANSCRIPT_FIELDS = [
    { key: "title", label: "Page heading" },
    { key: "note", label: "Note (optional)", type: "textarea" },
    { key: "documents_label", label: "Transcript PDF link text", hint: "e.g. View documented unofficial transcripts (PDF)" },
  ];

  const RESUME_FIELDS = [{ key: "title", label: "Page heading" }];

  /* ---------- Small helpers ---------- */

  function createElement(tagName, options = {}, children = []) {
    const element = document.createElement(tagName);
    if (options.className) element.className = options.className;
    if (options.text !== undefined) element.textContent = String(options.text);
    if (options.attributes) {
      for (const [attributeName, attributeValue] of Object.entries(options.attributes)) {
        if (attributeValue !== null && attributeValue !== undefined) element.setAttribute(attributeName, attributeValue);
      }
    }
    for (const child of children) if (child) element.appendChild(child);
    return element;
  }

  function getValueAtPath(rootObject, path) {
    return path.split(".").reduce((currentValue, key) => {
      if (currentValue === null || currentValue === undefined) return undefined;
      return currentValue[/^\d+$/.test(key) ? Number(key) : key];
    }, rootObject);
  }

  // Returns the array at listPath, creating an empty one if it is missing.
  function getListAtPath(listPath) {
    const pathKeys = listPath.split(".");
    const lastKey = pathKeys.pop();
    const parentObject = pathKeys.length ? getValueAtPath(editorState.workingContent, pathKeys.join(".")) : editorState.workingContent;
    if (parentObject === null || typeof parentObject !== "object") return null;
    if (!Array.isArray(parentObject[lastKey])) parentObject[lastKey] = [];
    return parentObject[lastKey];
  }

  function createUniqueSectionId(title) {
    let baseId = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 50) || "section";
    if (RESERVED_SECTION_IDS.has(baseId)) baseId = `section-${baseId}`;
    const existingIds = new Set(editorState.workingContent.sections.map((section) => section.id));
    let candidateId = baseId;
    let suffixNumber = 2;
    while (existingIds.has(candidateId)) candidateId = `${baseId}-${suffixNumber++}`;
    return candidateId;
  }

  /* ---------- Talking to the editor server ---------- */

  async function callApi(path, requestBody) {
    const response = await fetch(path, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": editorState.csrfToken || "" },
      body: JSON.stringify(requestBody || {}),
    });
    let responseData = {};
    try {
      responseData = await response.json();
    } catch (parseError) {
      responseData = {};
    }
    if (!response.ok) {
      const requestError = new Error(responseData.error || `Request failed (${response.status})`);
      requestError.status = response.status;
      throw requestError;
    }
    return responseData;
  }

  async function callApiWithLoginRetry(path, requestBody) {
    try {
      return await callApi(path, requestBody);
    } catch (requestError) {
      if (requestError.status !== 401) throw requestError;
      await requestLogin("Your session expired. Log in again — your unsaved changes are kept.");
      return callApi(path, requestBody);
    }
  }

  /* ---------- Dialogs ---------- */

  function requestLogin(message) {
    return new Promise((resolve) => {
      const dialog = createElement("dialog", { className: "editor-dialog" });
      const passwordInput = createElement("input", {
        attributes: { type: "password", autocomplete: "current-password", required: "", name: "password" },
      });
      const errorElement = createElement("div", { className: "editor-error", attributes: { role: "alert" } });
      const submitButton = createElement("button", { className: "editor-primary", text: "Log in", attributes: { type: "submit" } });
      const form = createElement("form", {}, [
        createElement("h2", { text: "Portfolio editor" }),
        message ? createElement("p", { className: "editor-hint", text: message }) : null,
        createElement("label", {}, [createElement("span", { text: "Password" }), passwordInput]),
        errorElement,
        createElement("div", { className: "editor-dialog-buttons" }, [submitButton]),
      ]);
      dialog.appendChild(form);
      dialog.addEventListener("cancel", (cancelEvent) => cancelEvent.preventDefault()); // Escape does not skip login

      form.addEventListener("submit", async (submitEvent) => {
        submitEvent.preventDefault();
        submitButton.disabled = true;
        errorElement.textContent = "";
        try {
          const response = await fetch("/api/login", {
            method: "POST",
            credentials: "same-origin",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ password: passwordInput.value }),
          });
          const responseData = await response.json().catch(() => ({}));
          if (!response.ok) throw new Error(responseData.error || "Login failed.");
          editorState.csrfToken = responseData.csrf_token;
          dialog.close();
          dialog.remove();
          resolve();
        } catch (loginError) {
          errorElement.textContent = loginError.message;
          passwordInput.value = "";
          passwordInput.focus();
        } finally {
          submitButton.disabled = false;
        }
      });

      document.body.appendChild(dialog);
      dialog.showModal();
      passwordInput.focus();
    });
  }

  // Shows a form for the given fields. Resolves with the entered values, or null if cancelled.
  function openFormDialog(title, fields, initialValues, description) {
    return new Promise((resolve) => {
      const dialog = createElement("dialog", { className: "editor-dialog" });
      const form = createElement("form", {}, [
        createElement("h2", { text: title }),
        description ? createElement("p", { className: "editor-hint", text: description }) : null,
      ]);
      const inputsByKey = new Map();

      for (const field of fields) {
        const initialValue = initialValues[field.key];
        let input;
        if (field.type === "textarea" || field.type === "lines") {
          input = createElement("textarea", { attributes: { rows: field.type === "lines" ? "6" : "5" } });
          input.value = field.type === "lines"
            ? (Array.isArray(initialValue) ? initialValue.join("\n") : "")
            : (initialValue === undefined || initialValue === null ? "" : String(initialValue));
        } else if (field.type === "select") {
          input = createElement("select");
          for (const option of field.options) input.appendChild(createElement("option", { text: option.label, attributes: { value: option.value } }));
          if (initialValue !== undefined) input.value = initialValue;
        } else {
          input = createElement("input", { attributes: { type: "text" } });
          input.value = initialValue === undefined || initialValue === null ? "" : String(initialValue);
        }
        input.name = field.key;
        if (field.required) input.required = true;
        const label = createElement("label", {}, [createElement("span", { text: field.label + (field.required ? " *" : "") }), input]);
        if (field.hint) label.appendChild(createElement("span", { className: "editor-hint", text: field.hint }));
        form.appendChild(label);
        inputsByKey.set(field.key, { field, input });
      }

      const cancelButton = createElement("button", { text: "Cancel", attributes: { type: "button" } });
      const saveButton = createElement("button", { className: "editor-primary", text: "Done", attributes: { type: "submit" } });
      form.appendChild(createElement("div", { className: "editor-dialog-buttons" }, [cancelButton, saveButton]));
      dialog.appendChild(form);

      let isFinished = false;
      function finish(result) {
        if (isFinished) return;
        isFinished = true;
        if (dialog.open) dialog.close();
        dialog.remove();
        resolve(result);
      }

      cancelButton.addEventListener("click", () => finish(null));
      dialog.addEventListener("close", () => finish(null));
      form.addEventListener("submit", (submitEvent) => {
        submitEvent.preventDefault();
        const enteredValues = {};
        for (const [fieldKey, { field, input }] of inputsByKey) {
          enteredValues[fieldKey] = field.type === "lines"
            ? input.value.split("\n").map((line) => line.trim()).filter(Boolean)
            : input.value.trim();
        }
        finish(enteredValues);
      });

      document.body.appendChild(dialog);
      dialog.showModal();
      const firstInput = form.querySelector("input, textarea, select");
      if (firstInput) firstInput.focus();
    });
  }

  /* ---------- Editing actions ---------- */

  function markChanged() {
    editorState.hasUnsavedChanges = true;
    updateStatus("Unsaved changes", true);
  }

  function getFieldsForItem(itemType, item) {
    if (itemType !== "section") return ITEM_SCHEMAS[itemType].fields;
    const sectionFields = [{ key: "title", label: "Section title", required: true, hint: "Also used in the menu." }];
    if (item.type === "about") {
      sectionFields.push(
        { key: "body", label: "Text", type: "textarea", hint: "Leave a blank line between paragraphs." },
        { key: "interests_title", label: "List heading", hint: "e.g. Interests" }
      );
    }
    if (item.type === "course_map") {
      sectionFields.push(
        { key: "body", label: "Text above the map (optional)", type: "textarea" },
        { key: "prior_title", label: "Second grid heading (optional)", hint: "e.g. Previous College (transferred)" },
        { key: "prior_note", label: "Second grid note (optional)", type: "textarea" }
      );
    }
    if (item.type === "page_link") {
      sectionFields.push(
        { key: "body", label: "Text (optional)", type: "textarea", hint: "Shown above the link. Leave a blank line between paragraphs." },
        { key: "page", label: "Links to", type: "select", options: LINKABLE_PAGE_OPTIONS },
        { key: "link_label", label: "Link text", hint: "e.g. Click here for my full unofficial transcript. Leave empty for the default." }
      );
    }
    return sectionFields;
  }

  async function editItem(listPath, itemIndex, itemType) {
    const list = getListAtPath(listPath);
    const item = list && list[itemIndex];
    if (!item) return;
    const enteredValues = await openFormDialog(`Edit ${ITEM_SCHEMAS[itemType].label}`, getFieldsForItem(itemType, item), item);
    if (!enteredValues) return;
    Object.assign(item, enteredValues);
    markChanged();
    rerender();
  }

  async function addItem(listPath, itemType) {
    const list = getListAtPath(listPath);
    if (!list) return;
    const schema = ITEM_SCHEMAS[itemType];
    let newItem;

    if (itemType === "section") {
      const enteredValues = await openFormDialog(
        "Add section",
        [
          { key: "title", label: "Section title", required: true },
          {
            key: "type",
            label: "Kind of section",
            type: "select",
            options: Object.entries(SECTION_TYPES).map(([typeName, typeLabel]) => ({ value: typeName, label: typeLabel })),
          },
        ],
        { type: "entries" }
      );
      if (!enteredValues) return;
      newItem = { id: createUniqueSectionId(enteredValues.title), title: enteredValues.title, type: enteredValues.type, items: [] };
      if (enteredValues.type === "about") Object.assign(newItem, { body: "", interests_title: "Interests" });
      if (enteredValues.type === "course_map") Object.assign(newItem, { body: "", prior_title: "", prior_note: "", prior_items: [] });
      if (enteredValues.type === "page_link") {
        const linkedPageName = /resume/i.test(enteredValues.title) ? "resume" : "transcript";
        Object.assign(newItem, { body: "", page: linkedPageName, link_label: renderer.linkablePages[linkedPageName].defaultLabel });
        delete newItem.items;
      }
    } else {
      const enteredValues = await openFormDialog(`Add ${schema.label}`, schema.fields, {});
      if (!enteredValues) return;
      newItem = Object.assign(schema.createEmpty ? schema.createEmpty() : {}, enteredValues);
    }

    if (schema.addToStart) list.unshift(newItem);
    else list.push(newItem);
    markChanged();
    rerender();
  }

  function deleteItem(listPath, itemIndex, itemType) {
    const list = getListAtPath(listPath);
    const item = list && list[itemIndex];
    if (!item) return;
    const itemName = item.title || item.label || item.term || item.text || item.category || item.date || "";
    const nestedCount = Array.isArray(item.items) ? item.items.length : Array.isArray(item.courses) ? item.courses.length : 0;
    const nestedWarning = nestedCount ? ` It contains ${nestedCount} item(s), which will also be removed.` : "";
    const question = `Delete this ${ITEM_SCHEMAS[itemType].label}${itemName ? ` ("${itemName}")` : ""}?${nestedWarning}\n\nNothing is permanent until you click Save.`;
    if (!window.confirm(question)) return;
    list.splice(itemIndex, 1);
    markChanged();
    rerender();
  }

  function moveItem(listPath, fromIndex, toIndex) {
    const list = getListAtPath(listPath);
    if (!list || toIndex < 0 || toIndex >= list.length || fromIndex === toIndex) return false;
    const [movedItem] = list.splice(fromIndex, 1);
    list.splice(toIndex, 0, movedItem);
    markChanged();
    rerender();
    return true;
  }

  async function editObjectFields(title, objectPath, fields) {
    const targetObject = getValueAtPath(editorState.workingContent, objectPath);
    if (!targetObject) return;
    const enteredValues = await openFormDialog(title, fields, targetObject);
    if (!enteredValues) return;
    Object.assign(targetObject, enteredValues);
    markChanged();
    rerender();
  }

  // For each section: its name in the menu, and whether it is a top-level item or sits in another item's dropdown.
  async function editMenu() {
    const content = editorState.workingContent;
    const fields = [];
    const initialValues = {};
    const sectionIds = new Set(content.sections.map((section) => section.id));
    const sectionHasDropdown = (section) => content.sections.some((otherSection) => otherSection !== section && otherSection.menu_parent === section.id);

    content.sections.forEach((section, sectionIndex) => {
      const nameFieldKey = `name_${sectionIndex}`;
      const parentFieldKey = `parent_${sectionIndex}`;
      const parentOptions = [{ value: "", label: "Top of menu" }];
      for (const otherSection of content.sections) {
        if (otherSection !== section) parentOptions.push({ value: otherSection.id, label: `Dropdown under "${renderer.getSectionMenuLabel(otherSection)}"` });
      }
      fields.push(
        { key: nameFieldKey, label: `"${section.title}" section: menu name` },
        { key: parentFieldKey, label: "Show in menu", type: "select", options: parentOptions }
      );
      initialValues[nameFieldKey] = renderer.getSectionMenuLabel(section);
      initialValues[parentFieldKey] = sectionIds.has(section.menu_parent) ? section.menu_parent : "";
      // Sections that already have a dropdown: how their own entry in it is named and where it sits.
      if (sectionHasDropdown(section)) {
        fields.push(
          { key: `dropdown_label_${sectionIndex}`, label: `"${section.title}" in its own dropdown: name`, hint: "Leave empty to use the section title." },
          {
            key: `dropdown_position_${sectionIndex}`,
            label: `"${section.title}" in its own dropdown: position`,
            type: "select",
            options: [{ value: "", label: "First" }, { value: "last", label: "Last" }],
          }
        );
        initialValues[`dropdown_label_${sectionIndex}`] = section.dropdown_label || "";
        initialValues[`dropdown_position_${sectionIndex}`] = section.dropdown_position === "last" ? "last" : "";
      }
    });

    const enteredValues = await openFormDialog(
      "Edit menu",
      fields,
      initialValues,
      "Names are shown exactly as typed; leave one empty to use the section title. An item with other sections under it becomes a dropdown button with its menu name (e.g. \"Academics\"), and that section is listed in the dropdown by its section title (or the name you give it, first or last). Those two settings appear once a section has a dropdown. Dropdowns are one level deep: an item that is itself in a dropdown can't have its own. The order follows the section order, so drag sections to change it."
    );
    if (!enteredValues) return;

    content.sections.forEach((section, sectionIndex) => {
      const enteredLabel = enteredValues[`name_${sectionIndex}`];
      if (enteredLabel) section.menu_label = enteredLabel;
      else delete section.menu_label;
      const enteredParentId = enteredValues[`parent_${sectionIndex}`];
      if (enteredParentId) section.menu_parent = enteredParentId;
      else delete section.menu_parent;
      if (`dropdown_label_${sectionIndex}` in enteredValues) {
        const enteredDropdownLabel = enteredValues[`dropdown_label_${sectionIndex}`];
        if (enteredDropdownLabel) section.dropdown_label = enteredDropdownLabel;
        else delete section.dropdown_label;
        if (enteredValues[`dropdown_position_${sectionIndex}`] === "last") section.dropdown_position = "last";
        else delete section.dropdown_position;
      }
    });
    markChanged();
    rerender();
  }

  /* ---------- Uploading the photo and resume PDF ---------- */

  function chooseFile(acceptedTypes) {
    return new Promise((resolve) => {
      const fileInput = createElement("input", { attributes: { type: "file", accept: acceptedTypes } });
      fileInput.addEventListener("change", () => resolve(fileInput.files[0] || null));
      fileInput.addEventListener("cancel", () => resolve(null));
      fileInput.click();
    });
  }

  // Sends the file to the editor server, which saves it under a new name in
  // site/images or site/files and returns that path.
  async function uploadFile(uploadKind, acceptedTypes) {
    const chosenFile = await chooseFile(acceptedTypes);
    if (!chosenFile) return null;
    if (chosenFile.size > MAXIMUM_UPLOAD_BYTES) {
      window.alert("That file is bigger than 10 MB. Choose a smaller one.");
      return null;
    }
    updateStatus("Uploading…", true);
    const sendFile = () =>
      fetch(`/api/upload?kind=${encodeURIComponent(uploadKind)}`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/octet-stream", "X-CSRF-Token": editorState.csrfToken || "" },
        body: chosenFile,
      });

    try {
      let response = await sendFile();
      if (response.status === 401) {
        await requestLogin("Your session expired. Log in again to finish the upload.");
        response = await sendFile();
      }
      const responseData = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(responseData.error || `Upload failed (${response.status})`);
      return responseData.path;
    } catch (uploadError) {
      updateStatus(`Upload failed: ${uploadError.message}`, true);
      window.alert(`Upload failed: ${uploadError.message}`);
      return null;
    }
  }

  async function uploadHeadshot() {
    const uploadedPath = await uploadFile("headshot", "image/jpeg,image/png,image/webp,image/gif");
    if (!uploadedPath) return;
    editorState.workingContent.profile.headshot = uploadedPath;
    markChanged();
    rerender();
    updateStatus("New photo added. Click Save to keep it.", true);
  }

  async function uploadResumePdf() {
    const uploadedPath = await uploadFile("resume", "application/pdf,.pdf");
    if (!uploadedPath) return;
    const content = editorState.workingContent;
    const previousPdfUrl = content.resume.pdf_url;
    content.resume.pdf_url = uploadedPath;
    // Point any header link that used the old PDF (e.g. "Resume (PDF)") at the new one.
    for (const link of content.profile.links || []) {
      if (previousPdfUrl && link.url === previousPdfUrl) link.url = uploadedPath;
    }
    markChanged();
    rerender();
    updateStatus("New resume PDF added. Click Save to keep it.", true);
  }

  async function uploadTranscriptPdf() {
    const uploadedPath = await uploadFile("transcript", "application/pdf,.pdf");
    if (!uploadedPath) return;
    editorState.workingContent.transcript.documents_pdf_url = uploadedPath;
    markChanged();
    rerender();
    updateStatus("New transcript PDF added. Click Save to keep it.", true);
  }

  /* ---------- Drag to reorder (press and hold the ⠿ handle, move, let go) ---------- */

  function startDrag(pointerEvent, itemElement, containerElement, listPath) {
    if (pointerEvent.button !== 0) return;
    pointerEvent.preventDefault();

    const handleElement = pointerEvent.currentTarget;
    handleElement.setPointerCapture(pointerEvent.pointerId);

    const otherItemElements = Array.from(containerElement.children).filter(
      (childElement) => childElement !== itemElement && childElement.hasAttribute("data-item-index")
    );
    const startIndex = Number(itemElement.dataset.itemIndex);
    const startPointerY = pointerEvent.clientY;
    const startScrollY = window.scrollY;
    let latestPointerY = pointerEvent.clientY;
    let targetIndex = startIndex;
    let autoScrollFrame = null;
    let isDragFinished = false;

    const dropIndicator = createElement("div", { className: "editor-drop-indicator" });
    document.body.appendChild(dropIndicator);
    itemElement.classList.add("editor-dragging");
    document.body.classList.add("editor-is-dragging");

    function updateDragPosition() {
      const dragOffsetY = latestPointerY - startPointerY + (window.scrollY - startScrollY);
      itemElement.style.transform = `translateY(${dragOffsetY}px)`;

      // The new position is the number of other items whose middle is above the pointer.
      targetIndex = otherItemElements.filter((otherElement) => {
        const otherRectangle = otherElement.getBoundingClientRect();
        return otherRectangle.top + otherRectangle.height / 2 < latestPointerY;
      }).length;

      const containerRectangle = containerElement.getBoundingClientRect();
      let indicatorTop;
      if (otherItemElements.length === 0) indicatorTop = containerRectangle.top;
      else if (targetIndex < otherItemElements.length) indicatorTop = otherItemElements[targetIndex].getBoundingClientRect().top - 3;
      else indicatorTop = otherItemElements[otherItemElements.length - 1].getBoundingClientRect().bottom + 1;
      dropIndicator.style.top = `${indicatorTop + window.scrollY}px`;
      dropIndicator.style.left = `${containerRectangle.left + window.scrollX}px`;
      dropIndicator.style.width = `${containerRectangle.width}px`;
    }

    // Scroll the page when the pointer is held near the top or bottom edge.
    function autoScrollStep() {
      const edgeDistance = 60;
      let scrollAmount = 0;
      if (latestPointerY < edgeDistance) scrollAmount = -Math.ceil((edgeDistance - latestPointerY) / 4);
      else if (latestPointerY > window.innerHeight - edgeDistance) scrollAmount = Math.ceil((latestPointerY - (window.innerHeight - edgeDistance)) / 4);
      if (scrollAmount !== 0) {
        window.scrollBy({ top: scrollAmount, behavior: "instant" });
        updateDragPosition();
      }
      autoScrollFrame = requestAnimationFrame(autoScrollStep);
    }

    function handlePointerMove(moveEvent) {
      latestPointerY = moveEvent.clientY;
      updateDragPosition();
    }
    function handlePointerUp() { finishDrag(true); }
    function handlePointerCancel() { finishDrag(false); }
    function handleKeyDown(keyEvent) { if (keyEvent.key === "Escape") finishDrag(false); }

    function finishDrag(shouldApplyMove) {
      if (isDragFinished) return;
      isDragFinished = true;
      cancelAnimationFrame(autoScrollFrame);
      handleElement.removeEventListener("pointermove", handlePointerMove);
      handleElement.removeEventListener("pointerup", handlePointerUp);
      handleElement.removeEventListener("pointercancel", handlePointerCancel);
      handleElement.removeEventListener("lostpointercapture", handlePointerCancel);
      window.removeEventListener("keydown", handleKeyDown);
      dropIndicator.remove();
      itemElement.classList.remove("editor-dragging");
      itemElement.style.transform = "";
      document.body.classList.remove("editor-is-dragging");
      if (shouldApplyMove && targetIndex !== startIndex) moveItem(listPath, startIndex, targetIndex);
    }

    handleElement.addEventListener("pointermove", handlePointerMove);
    handleElement.addEventListener("pointerup", handlePointerUp);
    handleElement.addEventListener("pointercancel", handlePointerCancel);
    handleElement.addEventListener("lostpointercapture", handlePointerCancel);
    window.addEventListener("keydown", handleKeyDown);
    updateDragPosition();
    autoScrollFrame = requestAnimationFrame(autoScrollStep);
  }

  /* ---------- Adding the controls to the page ---------- */

  function createControlButton(symbol, description, className) {
    return createElement("button", {
      className,
      text: symbol,
      attributes: { type: "button", title: description, "aria-label": description },
    });
  }

  function addItemControls(itemElement, containerElement, listPath, itemType) {
    const itemIndex = Number(itemElement.dataset.itemIndex);
    const itemLabel = ITEM_SCHEMAS[itemType].label;
    const controlsElement = createElement("div", { className: "editor-controls" });

    const dragHandle = createControlButton("⠿", `Drag to move this ${itemLabel} (or use the arrow keys)`, "editor-drag-handle");
    dragHandle.addEventListener("pointerdown", (pointerEvent) => startDrag(pointerEvent, itemElement, containerElement, listPath));
    dragHandle.addEventListener("keydown", (keyEvent) => {
      const direction = keyEvent.key === "ArrowUp" ? -1 : keyEvent.key === "ArrowDown" ? 1 : 0;
      if (direction === 0) return;
      keyEvent.preventDefault();
      if (moveItem(listPath, itemIndex, itemIndex + direction)) focusDragHandle(listPath, itemIndex + direction);
    });

    const editButton = createControlButton("✎", `Edit this ${itemLabel}`, "editor-edit-button");
    editButton.addEventListener("click", () => editItem(listPath, itemIndex, itemType));
    const deleteButton = createControlButton("✕", `Delete this ${itemLabel}`, "editor-delete-button");
    deleteButton.addEventListener("click", () => deleteItem(listPath, itemIndex, itemType));

    controlsElement.append(dragHandle, editButton, deleteButton);
    if (itemElement.tagName === "TR") {
      itemElement.prepend(createElement("td", { className: "editor-controls-cell" }, [controlsElement]));
    } else {
      itemElement.prepend(controlsElement);
    }
  }

  function focusDragHandle(listPath, itemIndex) {
    const containerElement = document.querySelector(`[data-list-path="${CSS.escape(listPath)}"]`);
    if (!containerElement) return;
    const itemElement = Array.from(containerElement.children).find((childElement) => childElement.dataset.itemIndex === String(itemIndex));
    const dragHandle = itemElement && itemElement.querySelector(".editor-drag-handle");
    if (dragHandle) dragHandle.focus();
  }

  function decoratePage() {
    for (const containerElement of document.querySelectorAll("[data-list-path]")) {
      const listPath = containerElement.dataset.listPath;
      const itemType = containerElement.dataset.itemType;
      const schema = ITEM_SCHEMAS[itemType];
      if (!schema) continue;

      const itemElements = Array.from(containerElement.children).filter((childElement) => childElement.hasAttribute("data-item-index"));
      for (const itemElement of itemElements) addItemControls(itemElement, containerElement, listPath, itemType);

      const addButton = createElement("button", { className: "editor-add-button", text: `+ Add ${schema.label}`, attributes: { type: "button" } });
      addButton.addEventListener("click", () => addItem(listPath, itemType));

      const tableElement = containerElement.tagName === "TBODY" ? containerElement.closest("table") : null;
      if (tableElement) {
        const headerRow = tableElement.querySelector("thead tr");
        if (headerRow) headerRow.prepend(createElement("th", { className: "editor-controls-cell" }));
        (tableElement.closest(".table-wrapper") || tableElement).after(addButton);
      } else {
        containerElement.after(addButton);
      }
    }
  }

  function createInlineButton(text, onClick) {
    const inlineButton = createElement("button", { className: "editor-inline-button", text, attributes: { type: "button" } });
    inlineButton.addEventListener("click", onClick);
    return inlineButton;
  }

  // Buttons for things that aren't lists: the photo, the menu and the resume PDF.
  function addPageButtons() {
    const landingElement = document.getElementById("landing");
    const headshotElement = landingElement.querySelector(".headshot");
    const photoButton = createInlineButton("Upload new photo", uploadHeadshot);
    if (headshotElement) headshotElement.appendChild(photoButton);
    else landingElement.appendChild(createElement("div", { className: "headshot" }, [photoButton]));

    const menuElement = document.getElementById("menu");
    menuElement.appendChild(createElement("div", { className: "editor-menu-actions" }, [createInlineButton("✎ Edit menu", editMenu)]));

    const resumePdfButtonText = editorState.workingContent.resume.pdf_url ? "Upload new resume PDF" : "Upload resume PDF";
    if (renderer.pageName === "resume") {
      const pageHeading = document.querySelector("#content .section-heading");
      if (pageHeading) pageHeading.after(createElement("div", {}, [createInlineButton(resumePdfButtonText, uploadResumePdf)]));
    }
    if (renderer.pageName === "home") {
      // Under the heading of each section that links to the resume.
      editorState.workingContent.sections.forEach((section) => {
        if (section.type !== "page_link" || section.page !== "resume") return;
        const sectionHeading = document.getElementById(section.id)?.querySelector(".section-heading");
        if (sectionHeading) sectionHeading.after(createElement("div", {}, [createInlineButton(resumePdfButtonText, uploadResumePdf)]));
      });
    }
    if (renderer.pageName === "transcript") {
      const pageHeading = document.querySelector("#content .section-heading");
      const transcriptPdfButtonText = editorState.workingContent.transcript.documents_pdf_url ? "Upload new transcript PDF" : "Upload transcript PDF";
      if (pageHeading) pageHeading.after(createElement("div", {}, [createInlineButton(transcriptPdfButtonText, uploadTranscriptPdf)]));
    }
  }

  function rerender() {
    const scrollPosition = window.scrollY;
    // Some "+ Add" buttons sit just outside the parts script.js redraws, so remove old ones first.
    for (const oldAddButton of document.querySelectorAll(".editor-add-button")) oldAddButton.remove();
    renderer.render(editorState.workingContent, { editing: !editorState.isPublicView });
    if (!editorState.isPublicView) {
      decoratePage();
      addPageButtons();
    }
    updateGithubBadge(); // the count depends on which repo links are on the page
    window.scrollTo({ top: scrollPosition, behavior: "instant" });
  }

  /* ---------- Public view: shows the page exactly as visitors see it ---------- */

  function readSavedPublicView() {
    try {
      return sessionStorage.getItem(PUBLIC_VIEW_STORAGE_KEY) === "1";
    } catch (storageError) {
      return false;
    }
  }

  function setPublicView(shouldShowPublicView) {
    editorState.isPublicView = shouldShowPublicView;
    try {
      sessionStorage.setItem(PUBLIC_VIEW_STORAGE_KEY, shouldShowPublicView ? "1" : "0");
    } catch (storageError) {
      // Remembering the mode is only a convenience; it still works without storage.
    }
    document.body.classList.toggle("editor-active", !shouldShowPublicView);
    document.body.classList.toggle("editor-public-view", shouldShowPublicView);
    if (editorState.viewSwitch) editorState.viewSwitch.setAttribute("aria-checked", String(shouldShowPublicView));
    rerender();
    updateStatus(editorState.hasUnsavedChanges ? "Unsaved changes" : EDITING_STATUS_MESSAGE, editorState.hasUnsavedChanges);
  }

  /* ---------- Sync GitHub repos: add repos from GitHub that aren't on the page yet ---------- */

  // A repo counts as "on the page" when its GitHub link appears anywhere in the content (usually a
  // project's link). Repos marked "Don't show again" are remembered by the editor server, on this computer only.
  const githubState = {
    repos: null,         // the public repos GitHub returned, newest first
    excludedUrls: [],    // normalized links of repos hidden with "Don't show again"
    username: null,
    errorMessage: null,
    isLoading: false,
    button: null,
    badge: null,
  };

  const SHORT_MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

  // https://www.GitHub.com/User/Repo.git/ -> https://github.com/user/repo (the server uses the same rules).
  function normalizeRepoUrl(rawUrl) {
    if (typeof rawUrl !== "string") return null;
    let cleanedUrl = rawUrl.trim().toLowerCase().replace(/^http:\/\//, "https://").replace("https://www.github.com/", "https://github.com/");
    cleanedUrl = cleanedUrl.replace(/[?#].*$/, "").replace(/\/+$/, "");
    if (cleanedUrl.endsWith(".git")) cleanedUrl = cleanedUrl.slice(0, -".git".length);
    return /^https:\/\/github\.com\/[a-z0-9-]{1,39}\/[a-z0-9._-]{1,100}$/.test(cleanedUrl) ? cleanedUrl : null;
  }

  // The GitHub username from the GitHub link in the header (Edit header).
  function findGithubUsername() {
    const profileLinks = (editorState.workingContent.profile && editorState.workingContent.profile.links) || [];
    for (const profileLink of profileLinks) {
      const usernameMatch = /^https?:\/\/(?:www\.)?github\.com\/([A-Za-z0-9-]{1,39})\/?$/i.exec(String((profileLink && profileLink.url) || "").trim());
      if (usernameMatch) return usernameMatch[1];
    }
    return null;
  }

  // Every GitHub repo link anywhere in the content.
  function collectLinkedRepoUrls(value, linkedRepoUrls = new Set()) {
    if (typeof value === "string") {
      const normalizedUrl = normalizeRepoUrl(value);
      if (normalizedUrl) linkedRepoUrls.add(normalizedUrl);
    } else if (Array.isArray(value)) {
      for (const childValue of value) collectLinkedRepoUrls(childValue, linkedRepoUrls);
    } else if (value && typeof value === "object") {
      for (const childValue of Object.values(value)) collectLinkedRepoUrls(childValue, linkedRepoUrls);
    }
    return linkedRepoUrls;
  }

  function getUnlinkedRepos() {
    if (!githubState.repos) return [];
    const linkedRepoUrls = collectLinkedRepoUrls(editorState.workingContent);
    return githubState.repos.filter((repo) => !linkedRepoUrls.has(repo.key));
  }

  function getUnsyncedRepos() {
    const excludedUrls = new Set(githubState.excludedUrls);
    return getUnlinkedRepos().filter((repo) => !excludedUrls.has(repo.key));
  }

  function getHiddenRepos() {
    const excludedUrls = new Set(githubState.excludedUrls);
    return getUnlinkedRepos().filter((repo) => excludedUrls.has(repo.key));
  }

  // The bubble on the button: how many repos are on GitHub but not on the page (hidden ones don't count).
  function updateGithubBadge() {
    if (!githubState.badge) return;
    let badgeText = "";
    let buttonTitle = "Add your GitHub repos that aren't on this page yet";
    if (githubState.errorMessage) {
      badgeText = "!";
      buttonTitle = githubState.errorMessage;
    } else if (githubState.repos) {
      const unsyncedCount = getUnsyncedRepos().length;
      badgeText = unsyncedCount ? String(unsyncedCount) : "";
      buttonTitle = unsyncedCount
        ? `${unsyncedCount} GitHub repo${unsyncedCount === 1 ? " isn't" : "s aren't"} on this page yet`
        : "Every GitHub repo is on this page or hidden";
    }
    githubState.badge.textContent = badgeText;
    githubState.badge.hidden = badgeText === "";
    githubState.badge.classList.toggle("editor-sync-badge-error", Boolean(githubState.errorMessage));
    githubState.button.title = buttonTitle;
    githubState.button.setAttribute("aria-label", badgeText && !githubState.errorMessage ? `Sync GitHub repos (${badgeText} not on this page)` : "Sync GitHub repos");
  }

  async function loadGithubRepos(shouldRefresh) {
    const githubUsername = findGithubUsername();
    githubState.isLoading = true;
    try {
      if (!githubUsername) throw new Error("Add your GitHub profile link (https://github.com/yourname) in Edit header first.");
      const repoListResult = await callApiWithLoginRetry("/api/github-repos", { username: githubUsername, refresh: Boolean(shouldRefresh) });
      githubState.repos = Array.isArray(repoListResult.repos) ? repoListResult.repos : [];
      githubState.excludedUrls = Array.isArray(repoListResult.excluded_urls) ? repoListResult.excluded_urls : [];
      githubState.username = repoListResult.username;
      githubState.errorMessage = null;
    } catch (loadError) {
      githubState.errorMessage = loadError.message;
    } finally {
      githubState.isLoading = false;
      updateGithubBadge();
    }
  }

  // Where added repos go: the section with the id "projects", or else the first entries section named like "…Projects".
  function findProjectsSection() {
    const sections = editorState.workingContent.sections || [];
    return sections.find((section) => section.id === "projects" && section.type === "entries")
      || sections.find((section) => section.type === "entries" && /project/i.test(String(section.title || "")))
      || null;
  }

  function formatRepoMonth(isoDate) {
    const parsedDate = new Date(isoDate);
    if (Number.isNaN(parsedDate.getTime())) return "";
    return `${SHORT_MONTH_NAMES[parsedDate.getUTCMonth()]} ${parsedDate.getUTCFullYear()}`;
  }

  // "Nov 2026" -> a number that sorts by date; anything else (e.g. "In development") -> null.
  function parseEntryMonth(datesText) {
    const monthMatch = /^([A-Za-z]{3})[A-Za-z]*\.?\s+(\d{4})/.exec(String(datesText || "").trim());
    if (!monthMatch) return null;
    const monthIndex = SHORT_MONTH_NAMES.findIndex((monthName) => monthName.toLowerCase() === monthMatch[1].toLowerCase());
    return monthIndex === -1 ? null : Number(monthMatch[2]) * 12 + monthIndex;
  }

  function createProjectFromRepo(repo) {
    return {
      title: repo.name.replace(/[-_]+/g, " ").trim() || repo.name,
      organization: repo.language || "",
      dates: formatRepoMonth(repo.created_at),
      link_url: repo.url,
      link_label: "GitHub repository",
      bullets: repo.description ? [repo.description] : [],
    };
  }

  // Projects are listed newest first, so put the new one above the first older dated project.
  function insertProjectByDate(projectItems, newProject) {
    const newProjectMonth = parseEntryMonth(newProject.dates);
    let insertIndex = projectItems.length;
    if (newProjectMonth !== null) {
      const olderProjectIndex = projectItems.findIndex((projectItem) => {
        const existingMonth = parseEntryMonth(projectItem && projectItem.dates);
        return existingMonth !== null && existingMonth < newProjectMonth;
      });
      if (olderProjectIndex !== -1) insertIndex = olderProjectIndex;
    }
    projectItems.splice(insertIndex, 0, newProject);
  }

  function describeRepo(repo) {
    const details = [repo.language, repo.created_at ? `created ${formatRepoMonth(repo.created_at)}` : "", repo.fork ? "fork" : "", repo.archived ? "archived" : ""];
    return details.filter(Boolean).join(" · ");
  }

  function createRepoSummary(repo) {
    const repoLink = createElement("a", { className: "editor-repo-name", text: repo.name, attributes: { href: repo.url, target: "_blank", rel: "noopener" } });
    return createElement("div", { className: "editor-repo-info" }, [
      repoLink,
      createElement("span", { className: "editor-repo-meta", text: describeRepo(repo) }),
      repo.description ? createElement("p", { className: "editor-repo-description", text: repo.description }) : null,
    ]);
  }

  const REPO_CHOICES = [
    { value: "add", label: "Add to Projects" },
    { value: "later", label: "Decide later" },
    { value: "hide", label: "Don't show again" },
  ];

  function openGithubSyncDialog() {
    const dialog = createElement("dialog", { className: "editor-dialog editor-github-dialog" });
    const form = createElement("form");
    const bodyElement = createElement("div", { className: "editor-github-body" });
    const errorElement = createElement("div", { className: "editor-error", attributes: { role: "alert" } });
    const refreshButton = createElement("button", { text: "Check GitHub again", attributes: { type: "button" } });
    const cancelButton = createElement("button", { text: "Cancel", attributes: { type: "button" } });
    const applyButton = createElement("button", { className: "editor-primary", text: "Apply", attributes: { type: "submit" } });
    form.append(
      createElement("h2", { text: "Sync GitHub repos" }),
      bodyElement,
      errorElement,
      createElement("div", { className: "editor-dialog-buttons" }, [createElement("span", { className: "editor-dialog-buttons-start" }, [refreshButton]), cancelButton, applyButton])
    );
    dialog.appendChild(form);

    let choiceInputsByRepoKey = new Map();
    let showAgainInputsByRepoKey = new Map();

    function showBody() {
      bodyElement.replaceChildren();
      choiceInputsByRepoKey = new Map();
      showAgainInputsByRepoKey = new Map();
      if (githubState.isLoading && !githubState.repos) {
        bodyElement.appendChild(createElement("p", { text: "Checking GitHub…" }));
        applyButton.disabled = true;
        return;
      }
      if (githubState.errorMessage) errorElement.textContent = githubState.errorMessage;
      if (!githubState.repos) {
        applyButton.disabled = true;
        return;
      }

      const projectsSection = findProjectsSection();
      const unsyncedRepos = getUnsyncedRepos();
      const hiddenRepos = getHiddenRepos();
      bodyElement.appendChild(createElement("p", {
        className: "editor-hint",
        text: `Public repos on github.com/${githubState.username} that aren't linked anywhere on your page. `
          + (projectsSection ? `Added repos become new entries in "${projectsSection.title}" that you can edit. Save, then Publish, to put them on the live site.` : "There is no Projects section to add them to, so add one first."),
      }));

      if (!unsyncedRepos.length) {
        bodyElement.appendChild(createElement("p", { className: "editor-github-empty", text: "Everything on GitHub is already on your page." }));
      } else {
        const repoList = createElement("ul", { className: "editor-repo-list" });
        unsyncedRepos.forEach((repo, repoIndex) => {
          const choiceGroup = createElement("div", { className: "editor-repo-choices", attributes: { role: "radiogroup", "aria-label": `What to do with ${repo.name}` } });
          const choiceInputs = [];
          for (const repoChoice of REPO_CHOICES) {
            const choiceInput = createElement("input", { attributes: { type: "radio", name: `repo-choice-${repoIndex}`, value: repoChoice.value } });
            if (repoChoice.value === "later") choiceInput.checked = true;
            if (repoChoice.value === "add" && !projectsSection) choiceInput.disabled = true;
            choiceInputs.push(choiceInput);
            choiceGroup.appendChild(createElement("label", {}, [choiceInput, createElement("span", { text: repoChoice.label })]));
          }
          choiceInputsByRepoKey.set(repo.key, choiceInputs);
          repoList.appendChild(createElement("li", { className: "editor-repo" }, [createRepoSummary(repo), choiceGroup]));
        });
        bodyElement.appendChild(repoList);
      }

      if (hiddenRepos.length) {
        const hiddenList = createElement("ul", { className: "editor-repo-list" });
        for (const repo of hiddenRepos) {
          const showAgainInput = createElement("input", { attributes: { type: "checkbox" } });
          showAgainInputsByRepoKey.set(repo.key, showAgainInput);
          hiddenList.appendChild(createElement("li", { className: "editor-repo" }, [
            createRepoSummary(repo),
            createElement("div", { className: "editor-repo-choices" }, [createElement("label", {}, [showAgainInput, createElement("span", { text: "Show again" })])]),
          ]));
        }
        bodyElement.appendChild(createElement("details", { className: "editor-hidden-repos" }, [
          createElement("summary", { text: `Hidden repos (${hiddenRepos.length})` }),
          hiddenList,
        ]));
      }
      applyButton.disabled = !unsyncedRepos.length && !hiddenRepos.length;
    }

    function close() {
      if (dialog.open) dialog.close();
      dialog.remove();
    }

    async function refreshFromGithub() {
      refreshButton.disabled = true;
      errorElement.textContent = "";
      bodyElement.replaceChildren(createElement("p", { text: "Checking GitHub…" }));
      await loadGithubRepos(true);
      refreshButton.disabled = false;
      showBody();
    }

    refreshButton.addEventListener("click", refreshFromGithub);
    cancelButton.addEventListener("click", close);
    dialog.addEventListener("close", () => dialog.remove());

    form.addEventListener("submit", async (submitEvent) => {
      submitEvent.preventDefault();
      errorElement.textContent = "";
      const reposByKey = new Map(githubState.repos.map((repo) => [repo.key, repo]));
      const reposToAdd = [];
      const urlsToHide = [];
      for (const [repoKey, choiceInputs] of choiceInputsByRepoKey) {
        const chosenValue = (choiceInputs.find((choiceInput) => choiceInput.checked) || {}).value;
        if (chosenValue === "add") reposToAdd.push(reposByKey.get(repoKey));
        if (chosenValue === "hide") urlsToHide.push(repoKey);
      }
      const urlsToShowAgain = [...showAgainInputsByRepoKey].filter(([, showAgainInput]) => showAgainInput.checked).map(([repoKey]) => repoKey);

      // Save the hidden list first, so nothing changes on the page if that fails.
      if (urlsToHide.length || urlsToShowAgain.length) {
        applyButton.disabled = true;
        try {
          const exclusionResult = await callApiWithLoginRetry("/api/github-exclusions", { exclude: urlsToHide, include: urlsToShowAgain });
          githubState.excludedUrls = exclusionResult.excluded_urls || [];
        } catch (exclusionError) {
          errorElement.textContent = `Couldn't save the hidden repos: ${exclusionError.message}`;
          applyButton.disabled = false;
          return;
        }
      }

      const projectsSection = findProjectsSection();
      if (reposToAdd.length && projectsSection) {
        if (!Array.isArray(projectsSection.items)) projectsSection.items = [];
        // Oldest first, so repos from the same month end up newest on top.
        const reposOldestFirst = reposToAdd.slice().sort((firstRepo, secondRepo) => String(firstRepo.created_at).localeCompare(String(secondRepo.created_at)));
        for (const repo of reposOldestFirst) insertProjectByDate(projectsSection.items, createProjectFromRepo(repo));
        markChanged();
        rerender();
      }
      updateGithubBadge();
      close();

      const summaryParts = [];
      if (reposToAdd.length) summaryParts.push(`Added ${reposToAdd.length} repo${reposToAdd.length === 1 ? "" : "s"} to ${projectsSection.title}`);
      if (urlsToHide.length) summaryParts.push(`hid ${urlsToHide.length}`);
      if (urlsToShowAgain.length) summaryParts.push(`showing ${urlsToShowAgain.length} again`);
      if (summaryParts.length) {
        const summaryText = summaryParts.join(", ").replace(/^./, (firstLetter) => firstLetter.toUpperCase());
        updateStatus(reposToAdd.length ? `${summaryText}. Save, then Publish, to put them on the live site.` : `${summaryText}.`, editorState.hasUnsavedChanges);
      }
    });

    document.body.appendChild(dialog);
    dialog.showModal();
    showBody();
    if (!githubState.repos && !githubState.isLoading) refreshFromGithub();
    else if (githubState.isLoading) {
      // Opened while the first check is still running: show the list as soon as it arrives.
      const waitForLoad = setInterval(() => {
        if (githubState.isLoading) return;
        clearInterval(waitForLoad);
        if (dialog.open) showBody();
      }, 200);
    }
  }

  function createGithubSyncButton() {
    githubState.badge = createElement("span", { className: "editor-sync-badge", attributes: { "aria-hidden": "true" } });
    githubState.badge.hidden = true;
    githubState.button = createElement("button", { className: "editor-sync-button", text: "Sync GitHub repos", attributes: { type: "button" } }, [githubState.badge]);
    githubState.button.addEventListener("click", openGithubSyncDialog);
    updateGithubBadge();
    return githubState.button;
  }

  /* ---------- Toolbar: save, discard, log out ---------- */

  function updateStatus(message, isUnsaved) {
    if (!editorState.statusElement) return;
    if (editorState.isPublicView && (message === EDITING_STATUS_MESSAGE || message === "Unsaved changes")) {
      message = editorState.hasUnsavedChanges
        ? "Public view: what visitors will see (includes unsaved changes)"
        : "Public view: what visitors will see";
    }
    editorState.statusElement.textContent = message;
    editorState.statusElement.classList.toggle("editor-unsaved", Boolean(isUnsaved));
    editorState.saveButton.disabled = !editorState.hasUnsavedChanges || editorState.isSaving;
  }

  async function saveContent() {
    if (editorState.isSaving || !editorState.hasUnsavedChanges) return;
    editorState.isSaving = true;
    updateStatus("Saving…", true);
    try {
      const saveResult = await callApiWithLoginRetry("/api/save", { content: editorState.workingContent });
      editorState.workingContent.last_updated = saveResult.last_updated;
      editorState.hasUnsavedChanges = false;
      editorState.isSaving = false;
      rerender();
      updateStatus("Saved. Click Publish to put it on the live site.", false);
    } catch (saveError) {
      editorState.isSaving = false;
      updateStatus(`Save failed: ${saveError.message}`, true);
    }
  }

  // Saves (if needed), then asks the editor server to commit the site folder and push it to GitHub.
  async function publish() {
    if (editorState.isPublishing || editorState.isSaving) return;
    const enteredValues = await openFormDialog(
      "Publish to the live site",
      [{ key: "message", label: "What changed?", required: true, hint: "Saved on GitHub as the commit message, e.g. \"Add new project\"." }],
      { message: "Update site content" },
      "This saves your changes, then sends the site folder to GitHub. Netlify updates the live site a minute or two later."
    );
    if (!enteredValues) return;
    if (editorState.hasUnsavedChanges) {
      await saveContent();
      if (editorState.hasUnsavedChanges) return; // the save failed and already says why
    }
    editorState.isPublishing = true;
    editorState.publishButton.disabled = true;
    updateStatus("Publishing to GitHub…", false);
    try {
      const publishResult = await callApiWithLoginRetry("/api/publish", { message: enteredValues.message });
      updateStatus(publishResult.message, false);
    } catch (publishError) {
      updateStatus(`Publish failed: ${publishError.message}`, true);
    } finally {
      editorState.isPublishing = false;
      editorState.publishButton.disabled = false;
    }
  }

  async function discardChanges() {
    if (editorState.hasUnsavedChanges && !window.confirm("Throw away all unsaved changes?")) return;
    const response = await fetch("content.json", { cache: "no-store" });
    editorState.workingContent = await response.json();
    editorState.hasUnsavedChanges = false;
    rerender();
    updateStatus("Changes discarded.", false);
  }

  // Logs out and stops the editor program straight away.
  async function disconnect() {
    if (editorState.hasUnsavedChanges && !window.confirm("You have unsaved changes. Disconnect anyway? They will be lost.")) return;
    editorState.hasUnsavedChanges = false;
    editorState.isDisconnected = true;
    try {
      await callApi("/api/disconnect", {});
    } catch (disconnectError) {
      // The editor may already be stopped; either way it is not running now.
    }
    showDisconnectedScreen();
  }

  function showDisconnectedScreen() {
    document.querySelector(".editor-toolbar")?.remove();
    document.body.classList.remove("editor-active", "editor-public-view");
    const dialog = createElement("dialog", { className: "editor-dialog" }, [
      createElement("form", {}, [
        createElement("h2", { text: "Editor disconnected" }),
        createElement("p", { text: "The editor has stopped. You can close this tab." }),
        createElement("p", { className: "editor-hint", text: "To edit again, open Portfolio Editor." }),
      ]),
    ]);
    dialog.addEventListener("cancel", (cancelEvent) => cancelEvent.preventDefault());
    document.body.appendChild(dialog);
    dialog.showModal();
  }

  function buildToolbar() {
    const toolbar = createElement("div", { className: "editor-toolbar", attributes: { role: "toolbar", "aria-label": "Editor" } });
    editorState.statusElement = createElement("span", { className: "editor-status", text: EDITING_STATUS_MESSAGE });

    editorState.viewSwitch = createElement("button", {
      className: "editor-view-switch",
      attributes: { type: "button", role: "switch", "aria-checked": "false", "aria-label": "Public view", title: "Switch between editing and the public view" },
    }, [createElement("span", { text: "Editor" }), createElement("span", { text: "Public view" })]);
    editorState.viewSwitch.addEventListener("click", () => setPublicView(!editorState.isPublicView));

    const toolbarButtons = [createGithubSyncButton()];
    const editHeaderButton = createElement("button", { text: "Edit header", attributes: { type: "button" } });
    editHeaderButton.addEventListener("click", () => editObjectFields("Edit header", "profile", PROFILE_FIELDS));
    toolbarButtons.push(editHeaderButton);

    if (renderer.pageName === "transcript") {
      const editTranscriptButton = createElement("button", { text: "Edit transcript details", attributes: { type: "button" } });
      editTranscriptButton.addEventListener("click", () => editObjectFields("Edit transcript details", "transcript", TRANSCRIPT_FIELDS));
      toolbarButtons.push(editTranscriptButton);
    }
    if (renderer.pageName === "resume") {
      const editResumeButton = createElement("button", { text: "Edit resume details", attributes: { type: "button" } });
      editResumeButton.addEventListener("click", () => editObjectFields("Edit resume details", "resume", RESUME_FIELDS));
      toolbarButtons.push(editResumeButton);
    }

    const discardButton = createElement("button", { text: "Discard changes", attributes: { type: "button" } });
    discardButton.addEventListener("click", discardChanges);
    editorState.saveButton = createElement("button", { className: "editor-primary", text: "Save", attributes: { type: "button", title: "Save (⌘S / Ctrl+S)" } });
    editorState.saveButton.addEventListener("click", saveContent);
    editorState.publishButton = createElement("button", {
      text: "Publish",
      attributes: { type: "button", title: "Save, then send the site to GitHub so Netlify updates the live site" },
    });
    editorState.publishButton.addEventListener("click", publish);
    const disconnectButton = createElement("button", {
      text: "Disconnect",
      attributes: { type: "button", title: "Log out and stop the editor" },
    });
    disconnectButton.addEventListener("click", disconnect);

    toolbar.append(editorState.viewSwitch, editorState.statusElement, ...toolbarButtons, discardButton, editorState.saveButton, editorState.publishButton, disconnectButton);
    document.body.appendChild(toolbar);
    updateStatus(editorState.statusElement.textContent, false);
  }

  /* ---------- Heartbeat: lets the editor stop itself when this tab closes ---------- */

  const HEARTBEAT_INTERVAL_MILLISECONDS = 10 * 1000;

  function sendPresenceSignal(signalPath) {
    // keepalive lets the request finish even while the tab is closing.
    return fetch(signalPath, {
      method: "POST",
      credentials: "same-origin",
      keepalive: true,
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
  }

  function sendHeartbeat() {
    if (editorState.isDisconnected) return;
    sendPresenceSignal("/api/heartbeat").catch(() => {
      updateStatus("The editor has stopped. Open Portfolio Editor again to keep going; unsaved changes stay in this tab.", true);
    });
  }

  function startHeartbeat() {
    sendHeartbeat();
    setInterval(sendHeartbeat, HEARTBEAT_INTERVAL_MILLISECONDS);
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") sendHeartbeat();
    });
    window.addEventListener("pageshow", (pageShowEvent) => {
      if (pageShowEvent.persisted) sendHeartbeat(); // came back with the Back button
    });
    window.addEventListener("pagehide", () => {
      if (editorState.isDisconnected) return;
      sendPresenceSignal("/api/page-closed").catch(() => {});
    });
  }

  /* ---------- Start ---------- */

  startHeartbeat();

  window.addEventListener("beforeunload", (unloadEvent) => {
    if (!editorState.hasUnsavedChanges) return;
    unloadEvent.preventDefault();
    unloadEvent.returnValue = "";
  });

  window.addEventListener("keydown", (keyEvent) => {
    if ((keyEvent.metaKey || keyEvent.ctrlKey) && keyEvent.key.toLowerCase() === "s") {
      keyEvent.preventDefault();
      saveContent();
    }
  });

  async function startEditor() {
    const loadedContent = await renderer.ready;
    if (!loadedContent) return; // script.js already shows the load error
    editorState.workingContent = structuredClone(loadedContent);

    const sessionResponse = await fetch("/api/session", { credentials: "same-origin", cache: "no-store" });
    const sessionData = await sessionResponse.json();
    if (sessionData.logged_in) editorState.csrfToken = sessionData.csrf_token;
    else await requestLogin();

    buildToolbar();
    setPublicView(readSavedPublicView());
    loadGithubRepos(false); // fills in the bubble on "Sync GitHub repos"; no need to wait for it
  }

  startEditor().catch((startError) => console.error("Editor failed to start:", startError));
})();
