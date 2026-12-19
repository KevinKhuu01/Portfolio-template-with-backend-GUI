#!/usr/bin/env python3
"""
Local editor for the portfolio site.

It runs only on this computer (it listens on 127.0.0.1, so nothing else on
your network can reach it). It serves the files in ../site with an editing
overlay added, and saves your changes to ../site/content.json. Commit and
push that file to publish. Netlify publishes only the site/ folder, so
nothing in editor/ is ever on the live website.

First run:   python3 editor/editor_server.py --set-password
Then:        python3 editor/editor_server.py

Uses only the Python standard library (3.9 or newer).
"""

from __future__ import annotations

import argparse
import datetime
import getpass
import hashlib
import hmac
import html
import http.cookies
import http.server
import json
import math
import os
import re
import secrets
import shutil
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
import webbrowser
from pathlib import Path
from urllib.parse import parse_qs, quote, unquote, urlsplit

if sys.version_info < (3, 9):
    sys.exit("The editor needs Python 3.9 or newer.")

# ---------------------------------------------------------------- settings

EDITOR_DIRECTORY = Path(__file__).resolve().parent
SITE_DIRECTORY = (EDITOR_DIRECTORY.parent / "site").resolve()
EDITOR_ASSET_DIRECTORY = EDITOR_DIRECTORY / "static"
CONTENT_FILE_PATH = SITE_DIRECTORY / "content.json"
PASSWORD_HASH_FILE_PATH = EDITOR_DIRECTORY / "password_hash.txt"
BACKUP_DIRECTORY = EDITOR_DIRECTORY / "backups"

LISTEN_ADDRESS = "127.0.0.1"
DEFAULT_PORT = 8765

SESSION_COOKIE_NAME = "portfolio_editor_session"
SESSION_IDLE_TIMEOUT_SECONDS = 60 * 60          # log out after 1 hour of no activity
SESSION_MAXIMUM_LIFETIME_SECONDS = 8 * 60 * 60  # and after 8 hours no matter what

MAXIMUM_REQUEST_BODY_BYTES = 2 * 1024 * 1024
MAXIMUM_UPLOAD_BYTES = 10 * 1024 * 1024

# Uploads get a fresh, server-chosen name (never the name from your computer),
# so an upload can't overwrite other files or escape these folders. Saving
# deletes uploads that content.json no longer uses.
UPLOAD_KINDS = {
    "headshot": {"directory": "images", "prefix": "headshot", "allowed_file_types": {"jpg", "png", "webp", "gif"}},
    "resume": {"directory": "files", "prefix": "resume", "allowed_file_types": {"pdf"}},
    "transcript": {"directory": "files", "prefix": "transcript", "allowed_file_types": {"pdf"}},
}
UPLOADED_FILE_NAME_PATTERN = re.compile(r"^(headshot|resume|transcript)-\d{8}-\d{6}-[0-9a-f]{6}\.(jpg|png|webp|gif|pdf)$")
MAXIMUM_STRING_LENGTH = 20_000
MAXIMUM_FIELD_NAME_LENGTH = 100
MAXIMUM_NESTING_DEPTH = 12
MAXIMUM_BACKUP_COUNT = 30

MINIMUM_PASSWORD_LENGTH = 12
MAXIMUM_PASSWORD_LENGTH = 1024
FAILED_LOGINS_BEFORE_LOCKOUT = 5
LOCKOUT_BASE_SECONDS = 30
LOCKOUT_MAXIMUM_SECONDS = 15 * 60

SCRYPT_COST_FACTOR = 2 ** 15
SCRYPT_BLOCK_SIZE = 8
SCRYPT_PARALLELISM = 1
SCRYPT_KEY_LENGTH = 32
SCRYPT_SALT_LENGTH = 16
SCRYPT_MAXIMUM_MEMORY = 64 * 1024 * 1024

# With --stop-when-closed, the editor page sends a heartbeat every 10 seconds.
# The server stops itself when the page says it closed (after a short grace
# period, so moving between pages or reloading doesn't stop it), or when no
# heartbeat arrives for a while (browsers slow down timers in background tabs).
PAGE_CLOSED_GRACE_SECONDS = 15
HEARTBEAT_TIMEOUT_SECONDS = 90
PRESENCE_CHECK_INTERVAL_SECONDS = 2

SECTION_ID_PATTERN = re.compile(r"^[a-z0-9][a-z0-9-]{0,59}$")
RESERVED_SECTION_IDS = {"landing", "menu", "content", "footer"}
ALLOWED_SECTION_TYPES = {"about", "entries", "news", "tech", "courses", "page_link", "course_map"}
LINKABLE_PAGE_NAMES = {"transcript", "resume"}

CONTENT_TYPES_BY_EXTENSION = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".ico": "image/x-icon",
    ".pdf": "application/pdf",
}
EDITOR_ASSET_NAMES = {"editor.js", "editor.css"}

CONTENT_SECURITY_POLICY = (
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: https:; "
    "connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
)

EDITOR_STYLESHEET_TAG = '<link rel="stylesheet" href="/__editor/editor.css">\n'
EDITOR_SCRIPT_TAG = '<script src="/__editor/editor.js"></script>\n'

# ---------------------------------------------------------------- passwords


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(SCRYPT_SALT_LENGTH)
    derived_key = hashlib.scrypt(
        password.encode("utf-8"),
        salt=salt,
        n=SCRYPT_COST_FACTOR,
        r=SCRYPT_BLOCK_SIZE,
        p=SCRYPT_PARALLELISM,
        maxmem=SCRYPT_MAXIMUM_MEMORY,
        dklen=SCRYPT_KEY_LENGTH,
    )
    return f"scrypt${SCRYPT_COST_FACTOR}${SCRYPT_BLOCK_SIZE}${SCRYPT_PARALLELISM}${salt.hex()}${derived_key.hex()}"


def verify_password(password: str, stored_hash: str) -> bool:
    try:
        algorithm, cost_factor, block_size, parallelism, salt_hex, key_hex = stored_hash.strip().split("$")
        if algorithm != "scrypt":
            return False
        expected_key = bytes.fromhex(key_hex)
        derived_key = hashlib.scrypt(
            password.encode("utf-8"),
            salt=bytes.fromhex(salt_hex),
            n=int(cost_factor),
            r=int(block_size),
            p=int(parallelism),
            maxmem=SCRYPT_MAXIMUM_MEMORY,
            dklen=len(expected_key),
        )
    except ValueError:
        return False
    return hmac.compare_digest(derived_key, expected_key)


def read_password_hash() -> str | None:
    try:
        stored_hash = PASSWORD_HASH_FILE_PATH.read_text(encoding="utf-8").strip()
    except FileNotFoundError:
        return None
    return stored_hash or None


def write_password_hash(stored_hash: str) -> None:
    file_descriptor = os.open(PASSWORD_HASH_FILE_PATH, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(file_descriptor, "w", encoding="utf-8") as password_file:
        password_file.write(stored_hash + "\n")
    os.chmod(PASSWORD_HASH_FILE_PATH, 0o600)


def set_password_interactively() -> None:
    print(f"Choose an editor password (at least {MINIMUM_PASSWORD_LENGTH} characters).")
    print("Only a scrypt hash of it is stored, in editor/password_hash.txt (ignored by git).")
    new_password = getpass.getpass("New password: ")
    if len(new_password) < MINIMUM_PASSWORD_LENGTH:
        sys.exit(f"Password must be at least {MINIMUM_PASSWORD_LENGTH} characters. Nothing was changed.")
    if len(new_password) > MAXIMUM_PASSWORD_LENGTH:
        sys.exit("Password is too long. Nothing was changed.")
    if getpass.getpass("Type it again: ") != new_password:
        sys.exit("The passwords did not match. Nothing was changed.")
    write_password_hash(hash_password(new_password))
    print("Password saved. Start the editor with: python3 editor/editor_server.py")


# ---------------------------------------------------------------- sessions and login throttling


class SessionStore:
    """Sessions live only in memory, so restarting the editor logs you out."""

    def __init__(self) -> None:
        self._sessions: dict[str, dict] = {}
        self._lock = threading.Lock()

    def create(self) -> tuple[str, str]:
        session_token = secrets.token_urlsafe(32)
        csrf_token = secrets.token_urlsafe(32)
        current_time = time.monotonic()
        with self._lock:
            self._sessions[session_token] = {
                "csrf_token": csrf_token,
                "created_at": current_time,
                "last_seen_at": current_time,
            }
        return session_token, csrf_token

    def get(self, session_token: str | None) -> dict | None:
        if not session_token:
            return None
        current_time = time.monotonic()
        with self._lock:
            session = self._sessions.get(session_token)
            if session is None:
                return None
            is_idle_too_long = current_time - session["last_seen_at"] > SESSION_IDLE_TIMEOUT_SECONDS
            is_too_old = current_time - session["created_at"] > SESSION_MAXIMUM_LIFETIME_SECONDS
            if is_idle_too_long or is_too_old:
                del self._sessions[session_token]
                return None
            session["last_seen_at"] = current_time
            return dict(session)

    def delete(self, session_token: str | None) -> None:
        if session_token:
            with self._lock:
                self._sessions.pop(session_token, None)


class LoginThrottle:
    """After 5 wrong passwords in a row, lock logins for 30s, then 60s, 120s, ... up to 15 minutes."""

    def __init__(self) -> None:
        self._consecutive_failure_count = 0
        self._locked_until = 0.0

    def seconds_until_allowed(self) -> float:
        return max(0.0, self._locked_until - time.monotonic())

    def record_failure(self) -> None:
        self._consecutive_failure_count += 1
        if self._consecutive_failure_count >= FAILED_LOGINS_BEFORE_LOCKOUT:
            extra_failures = self._consecutive_failure_count - FAILED_LOGINS_BEFORE_LOCKOUT
            lockout_seconds = min(LOCKOUT_MAXIMUM_SECONDS, LOCKOUT_BASE_SECONDS * (2 ** min(extra_failures, 10)))
            self._locked_until = time.monotonic() + lockout_seconds

    def record_success(self) -> None:
        self._consecutive_failure_count = 0
        self._locked_until = 0.0


class BrowserPresenceMonitor:
    """Tracks whether an editor page is still open, for --stop-when-closed."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._last_heartbeat_at = time.monotonic()  # gives the browser time to open the first page
        self._page_closed_at: float | None = None

    def record_heartbeat(self) -> None:
        with self._lock:
            self._last_heartbeat_at = time.monotonic()
            self._page_closed_at = None

    def record_page_closed(self) -> None:
        with self._lock:
            self._page_closed_at = time.monotonic()

    def is_browser_gone(self) -> bool:
        current_time = time.monotonic()
        with self._lock:
            if self._page_closed_at is not None and current_time - self._page_closed_at > PAGE_CLOSED_GRACE_SECONDS:
                return True
            return current_time - self._last_heartbeat_at > HEARTBEAT_TIMEOUT_SECONDS


def stop_server_when_browser_closes(editor_server: http.server.ThreadingHTTPServer) -> None:
    while True:
        time.sleep(PRESENCE_CHECK_INTERVAL_SECONDS)
        if browser_presence_monitor.is_browser_gone():
            print("No editor tab is open any more, so the editor is stopping.", flush=True)
            editor_server.shutdown()
            return


session_store = SessionStore()
login_throttle = LoginThrottle()
browser_presence_monitor = BrowserPresenceMonitor()
login_lock = threading.Lock()  # one password check at a time, so the throttle cannot be raced
save_lock = threading.Lock()

# ---------------------------------------------------------------- content validation and saving


def reject_json_constant(constant_name: str):
    raise ValueError(f"{constant_name} is not allowed")


def find_value_problem(value, depth: int) -> str | None:
    if depth > MAXIMUM_NESTING_DEPTH:
        return "Content is nested too deeply."
    if isinstance(value, str):
        return None if len(value) <= MAXIMUM_STRING_LENGTH else "A text field is too long."
    if value is None or isinstance(value, (bool, int, float)):
        return None
    if isinstance(value, list):
        for element in value:
            element_problem = find_value_problem(element, depth + 1)
            if element_problem:
                return element_problem
        return None
    if isinstance(value, dict):
        for field_name, field_value in value.items():
            if not isinstance(field_name, str) or len(field_name) > MAXIMUM_FIELD_NAME_LENGTH:
                return "Content has an invalid field name."
            field_problem = find_value_problem(field_value, depth + 1)
            if field_problem:
                return field_problem
        return None
    return "Content has an unsupported value type."


def find_content_problem(content) -> str | None:
    if not isinstance(content, dict):
        return "Content must be a JSON object."
    for required_key, required_type in (("profile", dict), ("sections", list), ("transcript", dict), ("resume", dict)):
        if not isinstance(content.get(required_key), required_type):
            return f"'{required_key}' is missing or has the wrong type."
    value_problem = find_value_problem(content, 0)
    if value_problem:
        return value_problem
    site_url = content["profile"].get("site_url")
    if site_url and (not isinstance(site_url, str) or not SITE_URL_PATTERN.match(site_url.strip().rstrip("/") + "/")):
        return "The site address must look like https://yourname.netlify.app"
    seen_section_ids = set()
    for section_number, section in enumerate(content["sections"], start=1):
        if not isinstance(section, dict):
            return f"Section {section_number} is not an object."
        section_id = section.get("id")
        if (
            not isinstance(section_id, str)
            or not SECTION_ID_PATTERN.match(section_id)
            or section_id in RESERVED_SECTION_IDS
        ):
            return f"Section {section_number} has an invalid id."
        if section_id in seen_section_ids:
            return f"Two sections share the id '{section_id}'."
        seen_section_ids.add(section_id)
        if section.get("type") not in ALLOWED_SECTION_TYPES:
            return f"Section {section_number} has an unknown type."
        if section.get("type") == "page_link" and section.get("page") not in LINKABLE_PAGE_NAMES:
            return f"Section {section_number} must link to the transcript or resume page."
        if not isinstance(section.get("items", []), list):
            return f"Section {section_number} has invalid items."
    return None


def prune_old_backups() -> None:
    backup_files = sorted(BACKUP_DIRECTORY.glob("content-*.json"))
    for old_backup_file in backup_files[:-MAXIMUM_BACKUP_COUNT]:
        old_backup_file.unlink(missing_ok=True)


def save_content(content: dict) -> str:
    """Back up the current file, then replace it atomically so a crash never leaves half a file."""
    last_updated = datetime.date.today().isoformat()
    content["last_updated"] = last_updated
    with save_lock:
        BACKUP_DIRECTORY.mkdir(exist_ok=True)
        if CONTENT_FILE_PATH.exists():
            backup_timestamp = datetime.datetime.now().strftime("%Y%m%d-%H%M%S-%f")
            (BACKUP_DIRECTORY / f"content-{backup_timestamp}.json").write_bytes(CONTENT_FILE_PATH.read_bytes())
            prune_old_backups()
        temporary_file_path = CONTENT_FILE_PATH.with_name(".content.json.tmp")
        with open(temporary_file_path, "w", encoding="utf-8") as temporary_file:
            json.dump(content, temporary_file, indent=2, ensure_ascii=False)
            temporary_file.write("\n")
            temporary_file.flush()
            os.fsync(temporary_file.fileno())
        os.replace(temporary_file_path, CONTENT_FILE_PATH)
    return last_updated


# ---------------------------------------------------------------- link preview tags
#
# Sites like LinkedIn, Discord and iMessage read a page's <head> without running
# JavaScript, so the preview card's title, description and photo are written into
# the HTML files themselves, between two marker comments, every time content is saved.

SHARE_TAGS_PATTERN = re.compile(r"(<!-- share-tags:start -->)(.*?)(<!-- share-tags:end -->)", re.DOTALL)
SITE_URL_PATTERN = re.compile(r"^https://[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+/?$")
SHARE_PAGES = (
    ("index.html", ""),
    ("transcript.html", "Unofficial Transcript"),
    ("resume.html", "Resume"),
)
SHARE_IMAGE_EXTENSIONS = (".jpg", ".jpeg", ".png", ".webp", ".gif")


def to_single_line(value) -> str:
    return " ".join(str(value or "").split())


def build_share_tags(content: dict, page_file_name: str, page_heading: str) -> str:
    profile = content.get("profile") if isinstance(content.get("profile"), dict) else {}
    owner_name = to_single_line(profile.get("name")) or "Portfolio"
    page_titles = {"index.html": f"{owner_name} Portfolio", "transcript.html": "Unofficial Transcript"}
    page_title = page_titles.get(page_file_name, f"{page_heading} · {owner_name}")
    default_description = " · ".join(part for part in (to_single_line(profile.get("role")), to_single_line(profile.get("school"))) if part)
    description = to_single_line(profile.get("share_description")) or default_description or "Personal portfolio"
    site_url = to_single_line(profile.get("site_url")).rstrip("/")
    if not SITE_URL_PATTERN.match(site_url + "/"):
        site_url = ""

    tag_lines = [
        f"<title>{html.escape(page_title)}</title>",
        f'<meta name="description" content="{html.escape(description, quote=True)}">',
        '<meta property="og:type" content="website">',
        f'<meta property="og:site_name" content="{html.escape(owner_name, quote=True)}">',
        f'<meta property="og:title" content="{html.escape(page_title, quote=True)}">',
        f'<meta property="og:description" content="{html.escape(description, quote=True)}">',
    ]
    has_image = False
    if site_url:
        page_url = f"{site_url}/" if page_file_name == "index.html" else f"{site_url}/{page_file_name}"
        tag_lines.append(f'<meta property="og:url" content="{html.escape(page_url, quote=True)}">')
        headshot_path = to_single_line(profile.get("headshot"))
        # Preview cards need a full https address to a photo (not an SVG) that lives on the site.
        if headshot_path and ":" not in headshot_path and headshot_path.lower().endswith(SHARE_IMAGE_EXTENSIONS):
            image_url = f"{site_url}/{quote(headshot_path.lstrip('/'), safe='/')}"
            tag_lines.append(f'<meta property="og:image" content="{html.escape(image_url, quote=True)}">')
            has_image = True
    tag_lines.append(f'<meta name="twitter:card" content="{"summary_large_image" if has_image else "summary"}">')
    return "\n".join(f"  {tag_line}" for tag_line in tag_lines)


def update_share_tags(content: dict) -> None:
    for page_file_name, page_heading in SHARE_PAGES:
        page_path = SITE_DIRECTORY / page_file_name
        if not page_path.is_file():
            continue
        page_html = page_path.read_text(encoding="utf-8")
        if not SHARE_TAGS_PATTERN.search(page_html):
            continue
        share_tags = build_share_tags(content, page_file_name, page_heading)
        updated_html = SHARE_TAGS_PATTERN.sub(lambda match: f"{match.group(1)}\n{share_tags}\n  {match.group(3)}", page_html, count=1)
        if updated_html == page_html:
            continue
        temporary_file_path = page_path.with_name(f".{page_file_name}.tmp")
        temporary_file_path.write_text(updated_html, encoding="utf-8")
        os.replace(temporary_file_path, page_path)


# ---------------------------------------------------------------- publishing to GitHub
#
# The Publish button saves, then runs fixed git commands in the project folder: add the website
# files, commit with the message typed in the editor, and push. The message is passed to git as a
# plain argument (never through a shell), only the website files are ever added, and git is told
# never to stop and ask for a password, so a problem shows up as an error instead of a hang.

PROJECT_DIRECTORY = EDITOR_DIRECTORY.parent
PUBLISHED_PATHS = ("site", "netlify.toml", ".gitignore")
MAXIMUM_COMMIT_MESSAGE_LENGTH = 200
GIT_COMMAND_TIMEOUT_SECONDS = 90
publish_lock = threading.Lock()


class PublishError(Exception):
    pass


def find_git_program() -> str:
    git_program = shutil.which("git") or "/usr/bin/git"
    if not Path(git_program).exists():
        raise PublishError("Git isn't installed on this Mac.")
    return git_program


def run_git(git_arguments: list[str]) -> subprocess.CompletedProcess:
    git_environment = dict(os.environ)
    git_environment["GIT_TERMINAL_PROMPT"] = "0"
    git_environment["GIT_SSH_COMMAND"] = "ssh -o BatchMode=yes -o ConnectTimeout=20"
    try:
        return subprocess.run(
            [find_git_program(), *git_arguments],
            cwd=PROJECT_DIRECTORY,
            env=git_environment,
            capture_output=True,
            text=True,
            timeout=GIT_COMMAND_TIMEOUT_SECONDS,
        )
    except subprocess.TimeoutExpired:
        raise PublishError("Git took too long to answer. Check your internet connection and try again.")


def last_lines(text: str, line_count: int = 6) -> str:
    return "\n".join(line for line in text.strip().splitlines()[-line_count:])


def clean_commit_message(raw_message) -> str:
    if not isinstance(raw_message, str):
        raise PublishError("The commit message must be text.")
    commit_message = " ".join(raw_message.split())
    if not commit_message:
        raise PublishError("Type a short message describing the update.")
    if len(commit_message) > MAXIMUM_COMMIT_MESSAGE_LENGTH:
        raise PublishError(f"Keep the message under {MAXIMUM_COMMIT_MESSAGE_LENGTH} characters.")
    return commit_message


def publish_site(raw_message) -> str:
    commit_message = clean_commit_message(raw_message)
    if not (PROJECT_DIRECTORY / ".git").is_dir():
        raise PublishError("This folder isn't a git repository yet.")
    with publish_lock:
        add_result = run_git(["add", "-A", "--", *PUBLISHED_PATHS])
        if add_result.returncode != 0:
            raise PublishError(f"git add failed:\n{last_lines(add_result.stderr)}")
        has_staged_changes = run_git(["diff", "--cached", "--quiet"]).returncode != 0
        if has_staged_changes:
            commit_result = run_git(["commit", "-m", commit_message])
            if commit_result.returncode != 0:
                raise PublishError(f"git commit failed:\n{last_lines(commit_result.stdout + commit_result.stderr)}")
        push_result = run_git(["push"])
        if push_result.returncode != 0:
            push_output = push_result.stderr
            if "Permission denied" in push_output or "passphrase" in push_output.lower():
                raise PublishError("GitHub refused the SSH key. If your key has a passphrase, add it to your Mac's keychain once in Terminal, then try again.")
            if "rejected" in push_output or "fetch first" in push_output:
                raise PublishError("GitHub has changes this computer doesn't have yet, so nothing was overwritten. Pull them first (git pull) in Terminal, then publish again.")
            raise PublishError(f"git push failed:\n{last_lines(push_output)}")
    if has_staged_changes:
        return "Published. Netlify will update the live site in a minute or two."
    if "Everything up-to-date" in push_result.stderr:
        return "Nothing new to publish: GitHub already has the latest site."
    return "Published earlier changes that hadn't been sent yet."


# ---------------------------------------------------------------- GitHub repos (the "Sync GitHub repos" button)
#
# The editor asks GitHub's public API for your public repositories, and the page compares them
# with the links already on your site. Repos you chose "Don't show again" for are remembered in
# editor/github_excluded_repos.json, which stays on this computer (git ignores the editor folder).

GITHUB_USERNAME_PATTERN = re.compile(r"^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$")
GITHUB_REPO_URL_PATTERN = re.compile(r"^https://github\.com/[A-Za-z0-9-]{1,39}/[A-Za-z0-9._-]{1,100}$")
GITHUB_API_TIMEOUT_SECONDS = 15
GITHUB_MAXIMUM_PAGES = 5            # 100 repos per page
GITHUB_CACHE_SECONDS = 5 * 60       # GitHub allows 60 unauthenticated requests an hour
MAXIMUM_EXCLUSION_CHANGES = 500
EXCLUDED_REPOS_FILE_PATH = EDITOR_DIRECTORY / "github_excluded_repos.json"

github_cache: dict[str, tuple[float, list]] = {}
github_lock = threading.Lock()


class GitHubError(Exception):
    """A problem reaching GitHub, worded for the person using the editor."""


def normalize_repo_url(raw_url) -> str | None:
    """https://www.GitHub.com/User/Repo.git/ -> https://github.com/user/repo, so links compare reliably."""
    if not isinstance(raw_url, str):
        return None
    cleaned_url = raw_url.strip().lower()
    cleaned_url = re.sub(r"^http://", "https://", cleaned_url)
    cleaned_url = cleaned_url.replace("https://www.github.com/", "https://github.com/", 1)
    cleaned_url = re.sub(r"[?#].*$", "", cleaned_url).rstrip("/")
    if cleaned_url.endswith(".git"):
        cleaned_url = cleaned_url[: -len(".git")]
    return cleaned_url if GITHUB_REPO_URL_PATTERN.match(cleaned_url) else None


def read_excluded_repo_urls() -> list[str]:
    try:
        stored_urls = json.loads(EXCLUDED_REPOS_FILE_PATH.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []
    if not isinstance(stored_urls, list):
        return []
    return sorted({normalized for normalized in map(normalize_repo_url, stored_urls) if normalized})


def write_excluded_repo_urls(excluded_urls: list[str]) -> None:
    temporary_file_path = EXCLUDED_REPOS_FILE_PATH.with_name(".github_excluded_repos.json.tmp")
    temporary_file_path.write_text(json.dumps(sorted(set(excluded_urls)), indent=2) + "\n", encoding="utf-8")
    os.replace(temporary_file_path, EXCLUDED_REPOS_FILE_PATH)


def request_github_json(api_url: str):
    github_request = urllib.request.Request(
        api_url,
        headers={
            "Accept": "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
            "User-Agent": "portfolio-editor",
        },
    )
    try:
        with urllib.request.urlopen(github_request, timeout=GITHUB_API_TIMEOUT_SECONDS) as github_response:
            return json.loads(github_response.read().decode("utf-8"))
    except urllib.error.HTTPError as http_error:
        if http_error.code == 404:
            raise GitHubError("GitHub has no user with that name. Check the GitHub link in Edit header.") from None
        if http_error.code in (403, 429) and http_error.headers.get("X-RateLimit-Remaining") == "0":
            reset_timestamp = http_error.headers.get("X-RateLimit-Reset", "")
            reset_text = ""
            if reset_timestamp.isdigit():
                reset_text = " Try again after " + datetime.datetime.fromtimestamp(int(reset_timestamp)).strftime("%-I:%M %p") + "."
            raise GitHubError("GitHub's hourly limit for checking repos was reached." + reset_text) from None
        raise GitHubError(f"GitHub answered with an error ({http_error.code}). Try again in a minute.") from None
    except (urllib.error.URLError, TimeoutError, OSError):
        raise GitHubError("Could not reach GitHub. Check your internet connection.") from None
    except ValueError:
        raise GitHubError("GitHub sent an answer the editor couldn't read.") from None


def fetch_github_repos(username: str, force_refresh: bool) -> list[dict]:
    """The user's public repos (forks included), newest first, cached for a few minutes."""
    cache_key = username.lower()
    with github_lock:
        cached_entry = github_cache.get(cache_key)
        if cached_entry and not force_refresh and time.time() - cached_entry[0] < GITHUB_CACHE_SECONDS:
            return cached_entry[1]

        repos = []
        for page_number in range(1, GITHUB_MAXIMUM_PAGES + 1):
            api_url = (
                f"https://api.github.com/users/{quote(username)}/repos"
                f"?type=owner&sort=created&direction=desc&per_page=100&page={page_number}"
            )
            page_repos = request_github_json(api_url)
            if not isinstance(page_repos, list):
                raise GitHubError("GitHub sent an answer the editor couldn't read.")
            for github_repo in page_repos:
                if not isinstance(github_repo, dict):
                    continue
                repo_url = normalize_repo_url(github_repo.get("html_url"))
                if not repo_url:
                    continue
                repos.append({
                    "key": repo_url,
                    "url": str(github_repo.get("html_url")),
                    "name": to_single_line(github_repo.get("name"))[:100],
                    "description": to_single_line(github_repo.get("description"))[:1000],
                    "language": to_single_line(github_repo.get("language"))[:100],
                    "created_at": to_single_line(github_repo.get("created_at"))[:40],
                    "fork": bool(github_repo.get("fork")),
                    "archived": bool(github_repo.get("archived")),
                })
            if len(page_repos) < 100:
                break
        github_cache[cache_key] = (time.time(), repos)
        return repos


# ---------------------------------------------------------------- uploads


def detect_file_type(file_bytes: bytes) -> str | None:
    """Identify a file by its first bytes, not by its name."""
    if file_bytes.startswith(b"\xff\xd8\xff"):
        return "jpg"
    if file_bytes.startswith(b"\x89PNG\r\n\x1a\n"):
        return "png"
    if file_bytes[:4] == b"RIFF" and file_bytes[8:12] == b"WEBP":
        return "webp"
    if file_bytes[:6] in (b"GIF87a", b"GIF89a"):
        return "gif"
    if file_bytes.startswith(b"%PDF-"):
        return "pdf"
    return None


def save_uploaded_file(upload_kind_name: str, file_bytes: bytes) -> str:
    upload_kind = UPLOAD_KINDS[upload_kind_name]
    file_type = detect_file_type(file_bytes)
    if file_type not in upload_kind["allowed_file_types"]:
        allowed_names = sorted(file_type_name.upper() for file_type_name in upload_kind["allowed_file_types"])
        allowed_names_text = allowed_names[0] if len(allowed_names) == 1 else ", ".join(allowed_names[:-1]) + " or " + allowed_names[-1]
        raise ValueError(f"That file type isn't allowed here. Choose a {allowed_names_text} file.")
    timestamp = datetime.datetime.now().strftime("%Y%m%d-%H%M%S")
    file_name = f"{upload_kind['prefix']}-{timestamp}-{secrets.token_hex(3)}.{file_type}"
    destination_directory = SITE_DIRECTORY / upload_kind["directory"]
    destination_directory.mkdir(exist_ok=True)
    temporary_file_path = destination_directory / f".{file_name}.tmp"
    temporary_file_path.write_bytes(file_bytes)
    os.replace(temporary_file_path, destination_directory / file_name)
    return f"{upload_kind['directory']}/{file_name}"


def collect_text_values(value, found_text_values: set) -> None:
    if isinstance(value, str):
        found_text_values.add(value)
    elif isinstance(value, list):
        for element in value:
            collect_text_values(element, found_text_values)
    elif isinstance(value, dict):
        for field_value in value.values():
            collect_text_values(field_value, found_text_values)


def remove_unused_uploads(content: dict) -> None:
    text_values: set = set()
    collect_text_values(content, text_values)
    referenced_paths = {text_value.split("?")[0].split("#")[0].strip().removeprefix("./") for text_value in text_values}
    for directory_name in ("images", "files"):
        directory_path = SITE_DIRECTORY / directory_name
        if not directory_path.is_dir():
            continue
        for file_path in directory_path.iterdir():
            is_editor_upload = UPLOADED_FILE_NAME_PATTERN.match(file_path.name) is not None
            if is_editor_upload and f"{directory_name}/{file_path.name}" not in referenced_paths:
                file_path.unlink(missing_ok=True)


def stop_server_soon(editor_server: http.server.ThreadingHTTPServer) -> None:
    """Stop the server from a separate thread, after the current response has been sent."""

    def stop_after_short_delay() -> None:
        time.sleep(0.3)
        editor_server.shutdown()

    threading.Thread(target=stop_after_short_delay, daemon=True).start()


# ---------------------------------------------------------------- static files


def resolve_site_file(request_path: str) -> Path | None:
    """Map a URL path to a file inside site/, refusing anything that could escape it."""
    decoded_path = unquote(request_path)
    if "\x00" in decoded_path or "\\" in decoded_path:
        return None
    relative_path = decoded_path.lstrip("/")
    if relative_path == "" or relative_path.endswith("/"):
        relative_path += "index.html"
    if any(path_part.startswith(".") for path_part in Path(relative_path).parts):
        return None  # blocks "..", hidden files and the temporary save file
    candidate_path = (SITE_DIRECTORY / relative_path).resolve()
    if not candidate_path.is_relative_to(SITE_DIRECTORY) or not candidate_path.is_file():
        return None
    if candidate_path.suffix.lower() not in CONTENT_TYPES_BY_EXTENSION:
        return None
    return candidate_path


def add_editor_tags(html_text: str) -> str:
    if "</head>" in html_text:
        html_text = html_text.replace("</head>", EDITOR_STYLESHEET_TAG + "</head>", 1)
    else:
        html_text = EDITOR_STYLESHEET_TAG + html_text
    if "</body>" in html_text:
        return html_text.replace("</body>", EDITOR_SCRIPT_TAG + "</body>", 1)
    return html_text + EDITOR_SCRIPT_TAG


# ---------------------------------------------------------------- HTTP handler


class EditorRequestHandler(http.server.BaseHTTPRequestHandler):
    server_version = "PortfolioEditor"
    sys_version = ""

    # ----- response helpers

    def allowed_hosts(self) -> set[str]:
        port = self.server.server_address[1]
        return {f"127.0.0.1:{port}", f"localhost:{port}"}

    def send_bytes(self, status_code: int, body: bytes, content_type: str, extra_headers=()) -> None:
        self.send_response(status_code)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Content-Security-Policy", CONTENT_SECURITY_POLICY)
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Cross-Origin-Opener-Policy", "same-origin")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        self.send_header("Cache-Control", "no-store")
        for header_name, header_value in extra_headers:
            self.send_header(header_name, header_value)
        self.end_headers()
        self.wfile.write(body)

    def send_json(self, status_code: int, response_data: dict, extra_headers=()) -> None:
        body = json.dumps(response_data).encode("utf-8")
        self.send_bytes(status_code, body, "application/json; charset=utf-8", extra_headers)

    def send_error_json(self, status_code: int, message: str) -> None:
        self.send_json(status_code, {"error": message})

    # ----- request checks

    def has_allowed_host(self) -> bool:
        # Blocks DNS-rebinding: a malicious site pointing its own domain at 127.0.0.1.
        return self.headers.get("Host", "") in self.allowed_hosts()

    def has_trusted_origin(self) -> bool:
        # Blocks other websites open in your browser from sending requests here.
        allowed_origins = {f"http://{allowed_host}" for allowed_host in self.allowed_hosts()}
        if self.headers.get("Origin") not in allowed_origins:
            return False
        fetch_site = self.headers.get("Sec-Fetch-Site")
        return fetch_site is None or fetch_site == "same-origin"

    def read_session_token(self) -> str | None:
        cookie_header = self.headers.get("Cookie")
        if not cookie_header:
            return None
        try:
            cookies = http.cookies.SimpleCookie(cookie_header)
        except http.cookies.CookieError:
            return None
        session_cookie = cookies.get(SESSION_COOKIE_NAME)
        return session_cookie.value if session_cookie else None

    def require_session(self) -> tuple[str, dict] | None:
        session_token = self.read_session_token()
        session = session_store.get(session_token)
        if session is None:
            self.send_error_json(401, "You are not logged in.")
            return None
        sent_csrf_token = self.headers.get("X-CSRF-Token", "")
        if not hmac.compare_digest(sent_csrf_token.encode("utf-8"), session["csrf_token"].encode("utf-8")):
            self.send_error_json(403, "Missing or wrong security token. Reload the page.")
            return None
        return session_token, session

    @staticmethod
    def build_session_cookie(session_token: str, maximum_age_seconds: int) -> str:
        return f"{SESSION_COOKIE_NAME}={session_token}; Path=/; HttpOnly; SameSite=Strict; Max-Age={maximum_age_seconds}"

    # ----- GET

    def do_GET(self) -> None:
        if not self.has_allowed_host():
            self.send_error_json(403, "Forbidden host.")
            return
        request_path = urlsplit(self.path).path

        if request_path == "/api/session":
            session = session_store.get(self.read_session_token())
            if session:
                self.send_json(200, {"logged_in": True, "csrf_token": session["csrf_token"]})
            else:
                self.send_json(200, {"logged_in": False})
            return
        if request_path.startswith("/api/"):
            self.send_error_json(404, "Not found.")
            return

        if request_path.startswith("/__editor/"):
            asset_name = request_path[len("/__editor/"):]
            if asset_name not in EDITOR_ASSET_NAMES:
                self.send_error_json(404, "Not found.")
                return
            asset_path = EDITOR_ASSET_DIRECTORY / asset_name
            self.send_bytes(200, asset_path.read_bytes(), CONTENT_TYPES_BY_EXTENSION[asset_path.suffix])
            return

        site_file_path = resolve_site_file(request_path)
        if site_file_path is None:
            self.send_error_json(404, "Not found.")
            return
        file_bytes = site_file_path.read_bytes()
        if site_file_path.suffix.lower() == ".html":
            file_bytes = add_editor_tags(file_bytes.decode("utf-8")).encode("utf-8")
        self.send_bytes(200, file_bytes, CONTENT_TYPES_BY_EXTENSION[site_file_path.suffix.lower()])

    # ----- POST

    def do_POST(self) -> None:
        if not self.has_allowed_host():
            self.send_error_json(403, "Forbidden host.")
            return
        if not self.has_trusted_origin():
            self.send_error_json(403, "Cross-site request blocked.")
            return
        if urlsplit(self.path).path == "/api/upload":
            self.handle_upload()
            return
        media_type = self.headers.get("Content-Type", "").split(";")[0].strip().lower()
        if media_type != "application/json":
            self.send_error_json(415, "Requests must be JSON.")
            return
        try:
            content_length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            self.send_error_json(400, "Bad Content-Length.")
            return
        if content_length <= 0 or content_length > MAXIMUM_REQUEST_BODY_BYTES:
            self.send_error_json(413, "Request is empty or too large.")
            return
        try:
            request_data = json.loads(self.rfile.read(content_length).decode("utf-8"), parse_constant=reject_json_constant)
        except (ValueError, RecursionError, UnicodeDecodeError):
            self.send_error_json(400, "Request is not valid JSON.")
            return
        if not isinstance(request_data, dict):
            self.send_error_json(400, "Request must be a JSON object.")
            return

        request_path = urlsplit(self.path).path
        if request_path == "/api/heartbeat":
            browser_presence_monitor.record_heartbeat()
            self.send_json(200, {"ok": True})
        elif request_path == "/api/page-closed":
            browser_presence_monitor.record_page_closed()
            self.send_json(200, {"ok": True})
        elif request_path == "/api/login":
            self.handle_login(request_data)
        elif request_path == "/api/disconnect":
            self.handle_disconnect()
        elif request_path == "/api/save":
            self.handle_save(request_data)
        elif request_path == "/api/publish":
            self.handle_publish(request_data)
        elif request_path == "/api/github-repos":
            self.handle_github_repos(request_data)
        elif request_path == "/api/github-exclusions":
            self.handle_github_exclusions(request_data)
        else:
            self.send_error_json(404, "Not found.")

    def handle_login(self, request_data: dict) -> None:
        password = request_data.get("password")
        if not isinstance(password, str) or not password or len(password) > MAXIMUM_PASSWORD_LENGTH:
            self.send_error_json(400, "Enter your password.")
            return
        with login_lock:
            seconds_to_wait = login_throttle.seconds_until_allowed()
            if seconds_to_wait > 0:
                self.send_error_json(429, f"Too many wrong passwords. Try again in {math.ceil(seconds_to_wait)} seconds.")
                return
            stored_hash = read_password_hash()
            if stored_hash is None:
                self.send_error_json(500, "No password is set. Run: python3 editor/editor_server.py --set-password")
                return
            if not verify_password(password, stored_hash):
                login_throttle.record_failure()
                self.send_error_json(401, "Wrong password.")
                return
            login_throttle.record_success()

        session_store.delete(self.read_session_token())  # never reuse an old session id
        session_token, csrf_token = session_store.create()
        self.send_json(
            200,
            {"csrf_token": csrf_token},
            [("Set-Cookie", self.build_session_cookie(session_token, SESSION_MAXIMUM_LIFETIME_SECONDS))],
        )

    def handle_disconnect(self) -> None:
        # Works even if the session has expired, so Disconnect always stops the editor.
        # Other websites still can't trigger it: do_POST already refused foreign origins.
        session_store.delete(self.read_session_token())
        self.send_json(200, {"disconnected": True}, [("Set-Cookie", self.build_session_cookie("", 0))])
        print("Disconnected from the editor page, so the editor is stopping.", flush=True)
        stop_server_soon(self.server)

    def handle_upload(self) -> None:
        media_type = self.headers.get("Content-Type", "").split(";")[0].strip().lower()
        if media_type != "application/octet-stream":
            self.send_error_json(415, "Uploads must be sent as a file.")
            return
        try:
            content_length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            self.send_error_json(400, "Bad Content-Length.")
            return
        if content_length <= 0 or content_length > MAXIMUM_UPLOAD_BYTES:
            self.send_error_json(413, f"Files must be smaller than {MAXIMUM_UPLOAD_BYTES // (1024 * 1024)} MB.")
            return
        file_bytes = self.rfile.read(content_length)
        if self.require_session() is None:
            return
        upload_kind_name = parse_qs(urlsplit(self.path).query).get("kind", [""])[0]
        if upload_kind_name not in UPLOAD_KINDS:
            self.send_error_json(400, "Unknown upload type.")
            return
        try:
            saved_path = save_uploaded_file(upload_kind_name, file_bytes)
        except ValueError as file_type_error:
            self.send_error_json(400, str(file_type_error))
            return
        except OSError as save_error:
            self.send_error_json(500, f"Could not save the file: {save_error.strerror}")
            return
        self.send_json(200, {"path": saved_path})

    def handle_publish(self, request_data: dict) -> None:
        if self.require_session() is None:
            return
        try:
            result_message = publish_site(request_data.get("message"))
        except PublishError as publish_error:
            self.send_error_json(400, str(publish_error))
            return
        self.send_json(200, {"published": True, "message": result_message})

    def handle_github_repos(self, request_data: dict) -> None:
        if self.require_session() is None:
            return
        username = request_data.get("username")
        if not isinstance(username, str) or not GITHUB_USERNAME_PATTERN.match(username):
            self.send_error_json(400, "Add your GitHub profile link (https://github.com/yourname) in Edit header first.")
            return
        try:
            repos = fetch_github_repos(username, request_data.get("refresh") is True)
        except GitHubError as github_error:
            self.send_error_json(502, str(github_error))
            return
        self.send_json(200, {"username": username, "repos": repos, "excluded_urls": read_excluded_repo_urls()})

    def handle_github_exclusions(self, request_data: dict) -> None:
        if self.require_session() is None:
            return
        urls_to_exclude = request_data.get("exclude", [])
        urls_to_include = request_data.get("include", [])
        if (
            not isinstance(urls_to_exclude, list) or not isinstance(urls_to_include, list)
            or len(urls_to_exclude) + len(urls_to_include) > MAXIMUM_EXCLUSION_CHANGES
        ):
            self.send_error_json(400, "Invalid list of repos.")
            return
        normalized_exclusions = [normalize_repo_url(raw_url) for raw_url in urls_to_exclude]
        normalized_inclusions = [normalize_repo_url(raw_url) for raw_url in urls_to_include]
        if None in normalized_exclusions or None in normalized_inclusions:
            self.send_error_json(400, "Only github.com repo links can be hidden.")
            return
        with github_lock:
            excluded_urls = (set(read_excluded_repo_urls()) | set(normalized_exclusions)) - set(normalized_inclusions)
            try:
                write_excluded_repo_urls(sorted(excluded_urls))
            except OSError as write_error:
                self.send_error_json(500, f"Could not save the hidden repos: {write_error.strerror}")
                return
        self.send_json(200, {"excluded_urls": sorted(excluded_urls)})

    def handle_save(self, request_data: dict) -> None:
        if self.require_session() is None:
            return
        content = request_data.get("content")
        content_problem = find_content_problem(content)
        if content_problem:
            self.send_error_json(400, content_problem)
            return
        try:
            last_updated = save_content(content)
            update_share_tags(content)
            remove_unused_uploads(content)
        except OSError as save_error:
            self.send_error_json(500, f"Could not write content.json: {save_error.strerror}")
            return
        self.send_json(200, {"saved": True, "last_updated": last_updated})

    def log_message(self, format_string: str, *arguments) -> None:
        sys.stderr.write(f"[editor] {self.command} {urlsplit(self.path).path} -> {arguments[1] if len(arguments) > 1 else ''}\n")


# ---------------------------------------------------------------- entry point


def main() -> None:
    argument_parser = argparse.ArgumentParser(description="Local editor for the portfolio site.")
    argument_parser.add_argument("--set-password", action="store_true", help="choose or change the editor password")
    argument_parser.add_argument("--port", type=int, default=DEFAULT_PORT, help=f"port to use (default {DEFAULT_PORT})")
    argument_parser.add_argument("--no-browser", action="store_true", help="do not open the browser automatically")
    argument_parser.add_argument(
        "--stop-when-closed", action="store_true", help="stop the editor automatically when its browser tab is closed"
    )
    arguments = argument_parser.parse_args()

    if arguments.set_password:
        set_password_interactively()
        return
    if read_password_hash() is None:
        sys.exit("No editor password yet. Run this first:\n  python3 editor/editor_server.py --set-password")
    if not CONTENT_FILE_PATH.is_file():
        sys.exit(f"Could not find {CONTENT_FILE_PATH}")
    try:
        # Clear out photos/PDFs that were uploaded last time but never saved.
        remove_unused_uploads(json.loads(CONTENT_FILE_PATH.read_text(encoding="utf-8")))
    except (OSError, ValueError) as cleanup_error:
        print(f"Skipped cleaning unused uploads: {cleanup_error}", flush=True)

    editor_server = http.server.ThreadingHTTPServer((LISTEN_ADDRESS, arguments.port), EditorRequestHandler)
    editor_url = f"http://127.0.0.1:{arguments.port}/"
    print(f"Portfolio editor running at {editor_url}", flush=True)
    print("Only this computer can reach it. Press Ctrl+C to stop.", flush=True)
    if arguments.stop_when_closed:
        print("It will also stop by itself when you close the editor tab.", flush=True)
        threading.Thread(target=stop_server_when_browser_closes, args=(editor_server,), daemon=True).start()
    if not arguments.no_browser:
        webbrowser.open(editor_url)
    try:
        editor_server.serve_forever()
    except KeyboardInterrupt:
        print("\nEditor stopped.")
    finally:
        editor_server.server_close()


if __name__ == "__main__":
    main()
