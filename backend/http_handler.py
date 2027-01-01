"""Local HTTP routing, request validation and response handling."""
import study_discovery
import agent_stream
from exam_store import Exams
from paper_store import Rounds
import school_sync
import school_discovery
import library_service
import reading_tools
import preparation
import academic_import
import calendar_store
import campus
import calendar_subscription
import markdown_files
import note_export
import json
import mimetypes
import re
import sys
import traceback
from http.server import BaseHTTPRequestHandler
from pathlib import Path
from urllib.parse import urlparse, unquote, quote, parse_qs
from original_inputs import local_limit, SCHOOL_MAX_BYTES


def route_post(app, path, data):
    if path in ('/api/exams/evidence','/api/schools/handbook'):
        import exam_evidence
        return exam_evidence.read_source(app, data, school=path.endswith('/handbook'))
    if path in ('/api/schools/matches', '/api/schools/stage', '/api/schools/ai-analyze', '/api/schools/cancel'):
        import school_intake
        if path.endswith('/cancel'):
            return school_intake.cancel(app, data)
        if path.endswith('/matches'):
            school_intake.require_ai(app)
            return school_intake.candidates(data.get('snapshot'))
        if path.endswith('/stage'):
            return school_intake.stage(app, data)
        return school_intake.analyze_course(app, data)
    if path == '/api/exams/notice-translation':
        import notice_translation
        return notice_translation.translate(app, data)
    if path == '/api/exams/material':
        return library_service.save_exam_material(app, data)
    if path == '/api/study-chat':
        from study_chat import command
        return command(vars(app), data)
    if path == '/api/notebook':
        from exam_notebook import Notebook
        return Notebook(vars(app)).action(data)
    if path == '/api/practice':
        return Rounds(vars(app)).action(data)
    if path == '/api/schools/programme':
        import school_programme
        return school_programme.analyze(app, data)
    if path == '/api/schools/etd':
        import school_etd
        return school_etd.search(app, data)
    if path == '/api/schools/papers':
        import school_papers
        return school_papers.manage(app, data)
    if path == '/api/schools/material':
        return school_sync.import_original(app, data)
    if path == '/api/schools/downloads':
        return school_sync.download_report(app, data)
    if path == '/api/schools/select':
        return Exams(vars(app)).select_school(data)
    if path == '/api/schools/discover':
        return school_discovery.discover(data.get('id'))
    if path in ('/api/schools/preview', '/api/schools/merge'):
        import school_assessments
        return school_assessments.review(app, data, commit=path.endswith('/merge'))
    if path == '/api/exams':
        return Exams(vars(app)).save(data)
    if path == '/api/exams/calendar-filter':
        return Exams(vars(app)).calendar_filter(data)
    if path == '/api/exams/scope':
        return Exams(vars(app)).lesson_scope(data.get('id'),data)
    if path == '/api/exams/review':
        return Exams(vars(app)).review(data)
    if path == '/api/exams/checked':
        return Exams(vars(app)).acknowledge(data)
    if path in ('/api/reading/pronounce', '/api/reading/translate'):
        try:
            return (reading_tools.pronounce if path.endswith('/pronounce') else reading_tools.translate)(data)
        except reading_tools.ReadingError as error:
            raise app.Problem(str(error)) from None
    details_match=re.fullmatch(r'/api/library/([\w-]+)/details',path)
    if details_match:return app.details_store().save(details_match[1],data)
    if path=='/api/library/manage':return app.file_store().manage(data)
    if path=='/api/trash/restore':return app.file_store().restore(data)
    if path.startswith('/api/ai/'):
        return app.ai_route(path,data)
    if path in ('/api/settings','/api/test'):
        raise app.Problem('已改用本机 Agent，请更新页面。',410)
    if path == '/api/library/recognize':return app.recognize_material(data)
    if path == '/api/context/upload':return app.upload_background(data)
    if path == '/api/academic-settings':return app.academic_store().save(data)
    if path in ('/api/campus/preview','/api/campus/save'):
        return campus.import_school(app,data,save=path.endswith('/save'))
    if path == '/api/calendar':
        document=calendar_store.Calendar(vars(app)).save(data)
        return {**document,'course_choices':calendar_store.imported_courses(document)}
    if path == '/api/calendar/subscribe':return calendar_subscription.subscribe(vars(app),data)
    if path == '/api/preparation/workspace':return preparation.Preparation(vars(app)).save_workspace(data)
    if path == '/api/preparation/feedback':return preparation.Preparation(vars(app)).feedback(data)
    if path == '/api/preparation/analyze':return preparation.Preparation(vars(app)).analyze(data)
    if path == '/api/preparation/generate':return preparation.Preparation(vars(app)).generate(data)
    if path == '/api/preparation/context':return preparation.Preparation(vars(app)).context(data.get('exam_id'))
    if path == '/api/preparation/exams':return preparation.Preparation(vars(app)).save_exams(data)
    if path == '/api/preparation/materials':return preparation.Preparation(vars(app)).save_materials(data)
    if path == '/api/calendar/import':return academic_import.Importer(vars(app)).recognize(data)
    if path == '/api/context/academic':
        cid = app.valid_id(data.get('course_id'))
        with app.course_lock(cid):
            c = app.get_course(cid)
            academic = app.academic_from_data(data)
            if academic:c['academic']=academic
            else:c.pop('academic',None)
            app.save_course(c)
            return c
    if path == '/api/library/upload':
        return app.upload_material(data)
    if path == '/api/library/metadata':
        return app.update_material_metadata(data)
    if path == '/api/import':
        return app.import_course(data)
    if path=='/api/units/from-material':return app.unit_store().from_material(data)
    if path=='/api/learning-settings/assist':return app.settings_store().assist(data)
    if path=='/api/learning-settings':return app.settings_store().save(data)
    if path=='/api/templates/assist':return app.template_store().assist(data)
    if path=='/api/templates':return app.template_store().save(data)
    if path=='/api/units/demo':return app.seed_unit_demo(data.get('kind','concepts'))
    unit_match=re.fullmatch(r'/api/units/([\w-]+)/(tags|annotations/([\w-]+)/move)',path)
    if unit_match:
        with app.course_lock(unit_match[1]):
            c=app.get_course(unit_match[1])
            return app.unit_store().update_tags(c,data) if unit_match[2]=='tags' else app.unit_store().move_annotation(c,unit_match[3],data)
    if path == '/api/demo':
        return app.seed_demo(force=True)
    match = re.fullmatch(r'/api/courses/([\w-]+)/([\w-]+)', path)
    if not match:
        raise app.Problem('接口不存在。', 404)
    return app.course_command(*match.groups(), data)


class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        pass  # No course text, credentials, or request bodies in logs.

    def log_failure(self):
        error_type, _, stack = sys.exc_info()
        if error_type is None:
            return
        frames = ' > '.join(f'{Path(frame.filename).name}:{frame.lineno}' for frame in traceback.extract_tb(stack))
        print(f'Local request failed ({error_type.__name__}) at {frames}', file=sys.stderr, flush=True)

    def respond(self, value, code=200, content_type='application/json; charset=utf-8', filename=None, attachment=False):
        raw = json.dumps(value, ensure_ascii=False).encode() if isinstance(value, (dict, list)) else value
        self.send_response(code)
        if content_type.startswith('text/') and 'charset=' not in content_type.lower():
            content_type += '; charset=utf-8'
        self.send_header('Content-Type', content_type)
        if filename:
            self.send_header('Content-Disposition', ("attachment" if attachment else "inline") + "; filename*=UTF-8''" + quote(filename, safe=''))
        self.send_header('Content-Length', str(len(raw)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        is_preview=bool(re.fullmatch(r'/api/(?:courses/[\w-]+/source-preview|preparation/files/[a-f0-9]{64}/preview|library/[\w-]+/preview)',urlparse(getattr(self,'path','')).path))
        self.send_header('X-Frame-Options', 'SAMEORIGIN' if is_preview else 'DENY')
        if content_type == 'image/svg+xml' and urlparse(self.path).path == '/api/markdown-file':
            self.send_header('Content-Security-Policy', "sandbox; default-src 'none'; style-src 'unsafe-inline'")
        else:
            self.send_header('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data: blob:; connect-src 'self'; media-src 'self' blob:; frame-src 'self' blob:; frame-ancestors "+("'self'" if is_preview else "'none'")+"; base-uri 'none'; form-action 'self'")
        self.end_headers()
        self.wfile.write(raw)

    def verify_host(self):
        app = self.app
        host = self.headers.get('Host', '')
        if host not in (f'127.0.0.1:{self.server.server_port}', f'localhost:{self.server.server_port}'):
            raise app.Problem('仅允许本机访问。', 403)

    def verify_api_origin(self):
        app = self.app
        origin = self.headers.get('Origin')
        if self.headers.get('Sec-Fetch-Site') not in (None, 'same-origin', 'none') or (origin and origin != 'http://' + self.headers['Host']):
            raise app.Problem('请求来源不受信任。', 403)

    def do_GET(self):
        app = self.app
        try:
            self.verify_host()
            path = unquote(urlparse(self.path).path)
            if path.startswith('/api/'):
                self.verify_api_origin()
            scope = re.fullmatch(r'/api/exams/([\w-]+)/scope', path)
            if scope:
                return self.respond(Exams(vars(app)).lesson_scope(scope[1]))
            book = re.fullmatch(r'/api/exams/([\w-]+)/notebook(?:/([\w-]+))?', path)
            if book:
                from exam_notebook import Notebook
                return self.respond(Notebook(vars(app)).view(*book.groups()))
            image = re.fullmatch(r'/api/practice/images/([\w-]+)/([\w-]+)/([\w-]+)/([\w-]+)', path)
            if image:
                from practice_tools import image_content
                raw, mime = image_content(vars(app), *image.groups())
                return self.respond(raw, content_type=mime)
            practice = re.fullmatch(r'/api/exams/([a-zA-Z0-9_-]+)/practice', path)
            if practice:
                return self.respond(Rounds(vars(app)).view(practice[1]))
            if path == '/api/schools':
                query = parse_qs(urlparse(self.path).query).get('q', [''])[0][:150]
                return self.respond({'schools': school_discovery.catalog().suggest(query)})
            if path == '/api/health':
                return self.respond({'ready': True, 'app': 'ai-xue'})
            if path == '/api/exams':
                return self.respond(Exams(vars(app)).view())
            pack = re.fullmatch(r'/api/courses/([\w-]+)/study-pack', path)
            if pack:
                with app.course_lock(pack[1]):
                    raw, filename = study_discovery.study_pack(app, pack[1])
                return self.respond(raw, content_type='text/markdown', filename=filename, attachment=True)
            if path == '/api/workspace':
                return self.respond({'user': app.workspace_profile()})
            if path == '/api/campus':
                return self.respond(campus.options())
            if path == '/api/campus/extension':
                return self.respond(campus.extension(app.ROOT),content_type='application/zip',
                                    filename='ai-xue-campus.zip',attachment=True)
            if path == '/api/ai':
                return self.respond(app.ai_state(cloud_only=True))
            if path == '/api/study':
                courses = sorted(app.course_records(), key=lambda c: c.get('updated_at', ''), reverse=True)
                store = app.unit_store()
                settings = app.settings_store().document()
                catalog = store.base_catalog()
                catalog['groups'].update(settings['groups'])
                return self.respond({'courses': courses, 'resources': app.library_items(courses),
                                     'settings': app.active_ai(), 'user': app.workspace_profile(),
                                     'capabilities': {**app.reading_tools.capabilities(), 'export': app.note_export.formats()},
                                     'method': app.METHOD, 'units': [store.item(c) for c in courses],
                                     'templates': settings['note_types'], 'classTypeDefaults': settings['class_type_defaults'],
                                     'tag_catalog': catalog})
            if path == '/api/state':
                return self.respond({**app.state(), 'user': app.workspace_profile()})
            if path=='/api/preparation':return self.respond(preparation.Preparation(vars(app)).view())
            prep_preview = re.fullmatch(r'/api/preparation/files/([a-f0-9]{64})/preview(?:/pages/([0-9]{1,5}))?', path)
            if prep_preview:
                resource, filename = preparation.Preparation(vars(app)).file(prep_preview[1])
                return self.preview_document(filename, app.vault_path(resource).read_bytes(),
                                             'paper-' + prep_preview[1], prep_preview[2],
                                             '/api/preparation/files/' + prep_preview[1] + '/preview')
            prep_file=re.fullmatch(r'/api/preparation/files/([a-f0-9]{64})',path)
            if prep_file:
                resource,filename=preparation.Preparation(vars(app)).file(prep_file[1])
                raw=app.vault_path(resource).read_bytes()
                suffix=Path(filename).suffix.lower()
                mime=academic_import.image_mime(raw)
                if not mime and suffix=='.pdf' and raw.startswith(b'%PDF-'):mime='application/pdf'
                if not mime and suffix in ('.txt','.md','.json','.yaml','.yml'):mime='text/plain'
                if not mime and suffix in ('.docx','.pptx'):mime=mimetypes.guess_type(filename)[0]
                return self.respond(raw,content_type=mime or 'application/octet-stream',filename=filename)
            if path=='/api/calendar':
                document=calendar_store.Calendar(vars(app)).document()
                return self.respond({**document,'course_choices':calendar_store.imported_courses(document)})
            if path=='/api/academic-settings':return self.respond(app.academic_store().document())
            reference_match=re.fullmatch(r'/api/academic-references/([a-f0-9]{64})',path)
            if reference_match:
                resource,filename=academic_import.Importer(vars(app)).file(reference_match[1])
                with app.vault_path(resource).open('rb') as stream:
                    raw = stream.read(academic_import.MAX_ATTACHMENT_BYTES + 1)
                if len(raw) > academic_import.MAX_ATTACHMENT_BYTES:
                    raise app.Problem('原件超过 5 MB。', 413)
                suffix=Path(filename).suffix.lower()
                mime=academic_import.image_mime(raw)
                if not mime and suffix=='.pdf' and raw.startswith(b'%PDF-'):mime='application/pdf'
                if not mime and suffix in ('.txt','.md','.json','.yaml','.yml'):mime='text/plain'
                if not mime and suffix in ('.docx','.pptx'):mime=mimetypes.guess_type(filename)[0]
                return self.respond(raw,content_type=mime or 'application/octet-stream',filename=filename)
            if path=='/api/learning-settings':return self.respond(app.settings_store().document())
            if path=='/api/templates':return self.respond(app.template_store().document())
            if path=='/api/units':return self.respond(app.unit_store().index())
            if path=='/api/tags':return self.respond(app.unit_store().catalog())
            if path=='/api/trash':return self.respond(app.file_store().listing())
            unit_match=re.fullmatch(r'/api/units/([\w-]+)',path)
            if unit_match:return self.respond(app.unit_store().item(app.get_course(unit_match[1]),True))
            if path == '/api/library':
                return self.respond({'items': app.library_items(), 'vault': str(app.VAULT)})
            original = re.fullmatch(r'/api/library/([\w-]+)/preview(?:/pages/([0-9]{1,5}))?',path)
            if original:
                item = app.find_library_item(original[1])
                if not item['available'] or item.get('note_id'):
                    raise app.Problem('找不到这份原件。', 404)
                with app.library_path(item['relative_path']).open('rb') as source:
                    raw = source.read(local_limit(item)+1)
                if len(raw)>local_limit(item):
                    raise app.Problem('原件超过可预览的大小。',413)
                return self.preview_document(item['filename'], raw, original[1], original[2],
                                             '/api/library/'+original[1]+'/preview')
            if path == '/api/markdown-file':
                params = parse_qs(urlparse(self.path).query)
                def value(key):
                    return params.get(key, [''])[0]
                resource = markdown_files.resolve(
                    app.VAULT, value('ref'), value('document'),
                    wiki=value('wiki') == '1', image=value('image') == '1',
                )
                if not resource:
                    raise app.Problem('在知识库中没有找到该附件。', 404)
                if resource.stat().st_size > markdown_files.MAX_FILE_SIZE:
                    raise app.Problem('附件超过 30 MB。', 413)
                if value('preview') == '1' and resource.suffix.lower() in ('.md', '.txt'):
                    return self.respond({'title': resource.stem, 'text': resource.read_text(encoding='utf-8-sig'),
                                         'path': resource.relative_to(app.VAULT.resolve()).as_posix()})
                return self.respond(resource.read_bytes(), content_type=markdown_files.FILE_TYPES[resource.suffix.lower()], filename=resource.name)
            details_match=re.fullmatch(r'/api/library/([\w-]+)/details',path)
            if details_match:return self.respond(app.details_store().get(details_match[1]))
            m = re.fullmatch(r'/api/library/([\w-]+)(/file)?', path)
            if m:
                item = app.find_library_item(m[1])
                if not item['available']:
                    raise app.Problem('本地文件不存在，请检查存放位置。', 404)
                resource = app.library_path(item['relative_path'])
                if m[2]:
                    return self.respond(resource.read_bytes(), content_type=mimetypes.guess_type(resource.name)[0] or 'application/octet-stream', filename=item['filename'])
                text = resource.read_text(encoding='utf-8-sig') if resource.suffix.lower() in ('.md', '.txt') and item['size'] <= 1000000 else None
                return self.respond({**item, 'text': text, 'version':app.file_store().snapshot(item)})
            export_match = re.fullmatch(r'/api/courses/([\w-]+)/notes/([\w-]+)/export/(docx|pdf)', path)
            if export_match:
                cid, nid, output_format = export_match.groups()
                note = app.get_note(cid, nid)
                try:
                    body = note_export.export(note, app.VAULT, output_format)
                except ValueError as error:
                    raise app.Problem(str(error), 422) from None
                return self.respond(body, content_type=note_export.MIME_TYPES[output_format],
                                    filename=note['title'] + '.' + output_format)
            m = re.fullmatch(r'/api/courses/([\w-]+)/notes/([\w-]+)', path)
            if m:
                return self.respond(app.get_note(*m.groups()))
            m = re.fullmatch(r'/api/courses/([\w-]+)/conversation', path)
            if m:
                with app.course_lock(m[1]):
                    return self.respond({'conversation': app.conversation(app.get_course(m[1]))})
            m = re.fullmatch(r'/api/courses/([\w-]+)/discussions', path)
            if m:
                return self.respond(app.list_discussions(m[1]))
            m = re.fullmatch(r'/api/courses/([\w-]+)/lessons/([\w-]+)', path)
            if m:
                c = app.get_course(m[1])
                app.get_block(c, m[2])
                lesson_path = app.folder(m[1], '讲解', m[2] + '.md')
                if not lesson_path.is_file():
                    raise app.Problem('这个学习块还没有生成讲解。', 404)
                lesson = lesson_path.read_text(encoding='utf-8')
                return self.respond({'content': lesson})
            preview_match=re.fullmatch(r'/api/courses/([\w-]+)/source-preview(?:/pages/(\d+))?',path)
            if preview_match:
                c = app.get_course(preview_match[1])
                item = app.find_library_item(c['origin_material_id'] if c.get('source_ref') else 'source-'+c['id'])
                if not item.get('available'):
                    raise app.Problem('原件已移走，请检查原路径。', 404)
                src = app.library_path(item['relative_path'])
                if not src.is_file():
                    raise app.Problem('原件已移走，请检查原路径。', 404)
                if src.stat().st_size > local_limit(item):
                    raise app.Problem('原件过大，无法打开。')
                return self.preview_document(src.name, src.read_bytes(), c['id'], preview_match[2])
            source_text=re.fullmatch(r'/api/courses/([\w-]+)/source-text',path)
            if source_text:
                c=app.get_course(source_text[1]);return self.respond({'filename':c['source_name'],'text':app.details_store().source_context(c)})
            m = re.fullmatch(r'/api/courses/([\w-]+)/source', path)
            if m:
                c = app.get_course(m[1])
                item=app.find_library_item(c['origin_material_id'] if c.get('source_ref') else 'source-'+c['id'])
                if not item.get('available'):
                    raise app.Problem('原件已移走，请检查原路径。', 404)
                src=app.library_path(item['relative_path'])
                if not src.is_file():
                    raise app.Problem('原件已移走，请检查原路径。', 404)
                if src.stat().st_size > local_limit(item):
                    raise app.Problem('原件过大，无法打开。')
                return self.respond(src.read_bytes(), content_type=mimetypes.guess_type(src.name)[0] or 'application/octet-stream')
            file = (app.ROOT / 'web' / (path.lstrip('/') or 'index.html')).resolve()
            if not file.is_relative_to((app.ROOT / 'web').resolve()) or not file.is_file():
                raise app.Problem('没有找到这个页面。', 404)
            return self.respond(file.read_bytes(), content_type=mimetypes.guess_type(file.name)[0] or 'application/octet-stream')
        except app.Problem as error:
            self.respond({'error': str(error)}, error.status)
        except Exception:
            self.log_failure()
            self.respond({'error': '读取失败，请检查本地文件。'}, 500)

    def preview_document(self, name, raw, key, page, base_url=None):
        import html
        from source_preview import preview_bytes, pdf_viewer, pdf_page
        import pypdfium2
        try:
            body, mime = preview_bytes(name, raw)
            if mime == 'application/pdf':
                if page is not None:
                    body, mime = pdf_page(body, int(page)), 'image/png'
                else:
                    body, mime = pdf_viewer(body, key, base_url), 'text/html; charset=utf-8'
        except (ValueError, pypdfium2.PdfiumError) as error:
            message = str(error) if isinstance(error, ValueError) else '无法预览此 PDF，请检查文件。'
            body = ('<!doctype html><meta charset="utf-8"><p>' + html.escape(message) + '</p>').encode()
            mime = 'text/html; charset=utf-8'
        return self.respond(body, content_type=mime)

    def stream_course(self, cid, action, data):
        app = self.app
        self.send_response(200)
        self.send_header('Content-Type', 'text/event-stream; charset=utf-8')
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Connection', 'close')
        self.end_headers()
        self.close_connection = True

        def send(kind, payload):
            body = json.dumps(payload, ensure_ascii=False)
            self.wfile.write(f'event: {kind}\ndata: {body}\n\n'.encode())
            self.wfile.flush()

        try:
            try:
                send('ready', {})
                with app.course_lock(cid):
                    course = app.get_course(cid)
                    with agent_stream.channel(app, course, action, data, send):
                        result = app.course_command(cid, action, data)
                send('done', result)
            except app.Problem as exc:
                send('error', {'error': str(exc), 'status': exc.status})
            except (BrokenPipeError, ConnectionResetError):
                return
            except Exception:
                self.log_failure()
                send('error', {'error': '本轮回答未完成，请重试。', 'status': 500})
        except (BrokenPipeError, ConnectionResetError):
            pass

    def do_POST(self):
        app = self.app
        try:
            self.verify_host()
            self.verify_api_origin()
            if self.headers.get('X-Study-App') != '1' or not self.headers.get('Content-Type', '').startswith('application/json'):
                raise app.Problem('请求格式无效。', 403)
            try:
                length = int(self.headers.get('Content-Length', '0'))
                limit = 23 * 1024 * 1024
                if urlparse(self.path).path in ('/api/schools/material', '/api/schools/handbook'):
                    limit = (SCHOOL_MAX_BYTES + 2) // 3 * 4 + 65536
                if not 0 < length <= limit:
                    raise app.Problem('请求数据过大或为空。', 413)
                data = json.loads(self.rfile.read(length))
            except (ValueError, TypeError):
                raise app.Problem('请求数据无效。', 400) from None
            if not isinstance(data, dict):
                raise app.Problem('请求数据无效。')
            path = urlparse(self.path).path
            stream = re.fullmatch(r'/api/courses/([a-zA-Z0-9_-]+)/(lesson|plan-chat|chat)/stream', path)
            if stream:
                return self.stream_course(*stream.groups(), data)
            self.respond(app.route_post(path, data))
        except app.Problem as error:
            self.respond({'error': str(error)}, error.status)
        except Exception:
            self.log_failure()
            self.respond({'error': '操作未完成，原有学习记录仍保留。请重试或检查本地文件。'}, 500)
