#!/usr/bin/env python3
"""学记一体 · local, file-first learning workspace."""
from pathlib import Path
import sys
_BACKEND = str(Path(__file__).resolve().parent / 'backend')
if _BACKEND not in sys.path:
    sys.path.insert(0, _BACKEND)
import subprocess
import tempfile
import reading_tools
import material_metadata
import resource_details
import learning_units
import learning_templates
import preparation
import academic_import
import study_settings
import calendar_store
import calendar_subscription
import academic_organization
import file_operations
import markdown_files
import note_export
import base64
import storage_core
from storage_core import Problem, now, uid, write_text, read_json, digest, valid_id, clean_text, parse_json
from demo_content import METHOD, DEMO_LESSONS, DEMO_SUMMARIES, DEMO_ANSWERS, DEMO_BLOCKS
import io
import json
import mimetypes
import os
import re
import sqlite3
import threading
import sys
import traceback
import ai_services
from contextlib import closing
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer as _ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlparse, unquote, quote, parse_qs
from urllib.request import Request, urlopen
from types import MethodType

import material_extract
import provider_settings
import course_workflow
import library_service
import http_handler

ROOT = Path(__file__).resolve().parent
VAULT = Path(os.environ.get('STUDY_VAULT', ROOT / '知识库'))
CONFIG = Path(os.environ.get('STUDY_CONFIG_DIR', ROOT / '.local')) / 'provider.json'
PORT = int(os.environ.get('PORT', 8767))
LOCK = threading.RLock()
COURSE_LOCKS = {}
AI_REVISION = 0


def write_json(path, value):
    return storage_core.write_json(path, value, writer=write_text)


def vault_path(path):
    resolved = path.resolve()
    root = VAULT.resolve()
    if resolved == root or not resolved.is_relative_to(root):
        raise Problem('资料路径无效，必须位于知识库内。', 403)
    return resolved


def content_etag(value):
    return digest(json.dumps(value, sort_keys=True, ensure_ascii=False))


def check_etag(data, current):
    if 'etag' in data and data['etag'] != current:
        raise Problem('内容已更改，请重新加载后再保存。', 409)


def unit_store():
    return learning_units.Units(globals())


def settings_store():
    return study_settings.Settings(globals())


def template_store():
    return learning_templates.Templates(globals())


def file_store():
    return file_operations.Files(globals())


def details_store():
    return resource_details.Details(globals())


def academic_store():
    return academic_organization.Organization(globals())


# Bind the facade itself so services see current configuration and replaceable hooks.
_app = sys.modules[__name__]
extract = MethodType(material_extract.extract, _app)

ask = MethodType(provider_settings.ask, _app)
active_ai = MethodType(provider_settings.active_ai, _app)
ai_state = MethodType(provider_settings.ai_state, _app)
ai_route = MethodType(provider_settings.ai_route, _app)


folder = MethodType(course_workflow.folder, _app)
course_lock = MethodType(course_workflow.course_lock, _app)
version_outline = MethodType(course_workflow.version_outline, _app)
get_course = MethodType(course_workflow.get_course, _app)
save_course = MethodType(course_workflow.save_course, _app)
get_block = MethodType(course_workflow.get_block, _app)
effective_note_kind = MethodType(course_workflow.effective_note_kind, _app)
make_outline = MethodType(course_workflow.make_outline, _app)
scheduled_lesson = MethodType(course_workflow.scheduled_lesson, _app)
import_course = MethodType(course_workflow.import_course, _app)
conversation = MethodType(course_workflow.conversation, _app)
save_conversation = MethodType(course_workflow.save_conversation, _app)
dialogue_context = course_workflow.dialogue_context
plan_chat = MethodType(course_workflow.plan_chat, _app)
get_lesson = MethodType(course_workflow.get_lesson, _app)
list_discussions = MethodType(course_workflow.list_discussions, _app)
chat = MethodType(course_workflow.chat, _app)
finish = MethodType(course_workflow.finish, _app)
get_note = MethodType(course_workflow.get_note, _app)
state = MethodType(course_workflow.state, _app)
seed_demo = MethodType(course_workflow.seed_demo, _app)
seed_unit_demo = MethodType(course_workflow.seed_unit_demo, _app)
course_command = MethodType(course_workflow.course_command, _app)

LIBRARY_DIRS = library_service.LIBRARY_DIRS
LIBRARY_EXTENSIONS = library_service.LIBRARY_EXTENSIONS
classification = MethodType(library_service.classification, _app)
course_records = MethodType(library_service.course_records, _app)
library_index = MethodType(library_service.library_index, _app)
library_path = MethodType(library_service.library_path, _app)
ensure_library_folders = MethodType(library_service.ensure_library_folders, _app)
library_items = MethodType(library_service.library_items, _app)
find_library_item = MethodType(library_service.find_library_item, _app)
upload_material = MethodType(library_service.upload_material, _app)
update_material_metadata = MethodType(library_service.update_material_metadata, _app)
academic_from_data = MethodType(library_service.academic_from_data, _app)
background_context = MethodType(library_service.background_context, _app)
material_text = MethodType(library_service.material_text, _app)
reference_course_ids = MethodType(library_service.reference_course_ids, _app)
recognize_learning_material = MethodType(library_service.recognize_learning_material, _app)
timetable_matches = library_service.timetable_matches
recognize_material = MethodType(library_service.recognize_material, _app)
resolved_material_fields = MethodType(library_service.resolved_material_fields, _app)
upload_background = MethodType(library_service.upload_background, _app)
workspace_profile = MethodType(library_service.workspace_profile, _app)

route_post = MethodType(http_handler.route_post, _app)


class ThreadingHTTPServer(_ThreadingHTTPServer):
    # Chromium requests the independent script and style assets in a burst.
    # macOS can refuse those connections with socketserver's default backlog of five.
    request_queue_size = 128


class Handler(http_handler.Handler):
    app = _app


def initialize():
    VAULT.mkdir(parents=True, exist_ok=True)
    ensure_library_folders()
    file_store().reconcile()


if __name__ == '__main__':
    initialize()
    server = ThreadingHTTPServer(('127.0.0.1', PORT), Handler)
    print(f'学记一体已启动：http://127.0.0.1:{PORT}', flush=True)
    print(f'本地知识库：{VAULT}', flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        server.server_close()
