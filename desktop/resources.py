"""Explicit release inputs. Never walk the checkout, user data or local settings."""
from hashlib import sha256
import importlib.metadata
from pathlib import Path
import re
import shutil
import sys

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
OUT = HERE / 'build'
VERSION = '2.2.1'
NAME = 'AI 学'
# Verified against the archive pinned in tools/install_markdown_diagrams.py.
MERMAID_SCRIPT_SHA256 = '336df803d87a38b70a01e736e666c8f7601d2ce42f5e47c8fafe5d721074b9a3'
PYTHON_SOURCES = """
academic_attachments academic_import academic_organization academic_rows agent_stream ai_services
calendar_store calendar_subscription campus chat_input course_demo course_dialogue course_import
course_notes course_workflow demo_content exam_arrangements exam_evidence exam_identity exam_language exam_notebook exam_practice exam_progress exam_store file_operations http_handler
learning_templates learning_units library_service local_model markdown_files material_extract material_metadata
note_export notice_translation original_inputs paper_store practice_builder practice_planner practice_paper practice_tools preparation provider_settings reading_paths reading_tools
resource_details school_directory school_discovery school_sync school_assessments school_review school_intake school_analysis school_etd school_papers school_programme programme_tables server source_preview storage_core
study_discovery study_settings timetable_image xjtlu_calendar
""".split()


def python_source_path(name):
    direct = ROOT / f'{name}.py'
    return direct if direct.is_file() else ROOT / 'backend' / f'{name}.py'


def copy_web(dest):
    """Ship the active desktop surface, not the schedule prototypes or extensions."""
    dest.mkdir(exist_ok=True, parents=True)
    web = ROOT / 'web'
    index = (web / 'index.html').read_text()
    paths = set(re.findall(r'(?:src|href)="/([a-zA-Z0-9._/-]+)"', index))
    paths.update(('index.html', 'source-viewer.css', 'source-viewer.js'))
    for folder in ('vendor/fonts', 'vendor/licenses'):
        paths.update(p.relative_to(web).as_posix() for p in (web / folder).iterdir()
                     if p.is_file() and not p.name.startswith('.'))
    runtime = web / 'vendor/mermaid-runtime.js'
    if runtime.is_file():
        if runtime.is_symlink() or checksum(runtime) != MERMAID_SCRIPT_SHA256:
            raise RuntimeError('Unverified Mermaid runtime. Reinstall the pinned distribution.')
        paths.add('vendor/mermaid-runtime.js')
    for path in sorted(paths):
        src = web / path
        if '..' in Path(path).parts or src.is_symlink() or not src.resolve().is_relative_to(web):
            raise RuntimeError('Invalid desktop asset')
        target = dest / path
        target.parent.mkdir(exist_ok=True, parents=True)
        shutil.copyfile(src, target)


def copy_assets(dest):
    copy_web(dest / 'web')
    (dest / 'data').mkdir(exist_ok=True)
    shutil.copyfile(ROOT / 'data/universities.json.gz', dest / 'data/universities.json.gz')
    shutil.copyfile(ROOT / 'THIRD_PARTY_NOTICES.md', dest / 'THIRD_PARTY_NOTICES.md')


def bundle_translation(dest, offline=False):
    # Every build starts with an empty destination and verified public archives.
    # Never package a user's existing SQLite database or local model directory.
    sys.path.insert(0, str(ROOT/'tools'))
    try:
        from install_reading_tools import MODELS, install
    finally:
        sys.path.pop(0)
    cache = OUT / 'deps/reading'
    cache.mkdir(parents=True, exist_ok=True)
    required = [name+'.argosmodel' for name in MODELS] + ['ecdict.csv', 'LICENSE']
    missing = [name for name in required if not (cache/name).is_file()]
    if offline and missing:
        raise FileNotFoundError('Missing reading pack archive(s): ' + ', '.join(missing))
    models = dest / 'data/translation-models'
    if models.exists():
        raise FileExistsError('Build the reading pack into an empty staging area')
    install(models, cache)


def copy_licenses(dest, reading=False):
    dest.mkdir(exist_ok=True)
    shutil.copyfile(Path(sys.base_prefix) / f'lib/python{sys.version_info.major}.{sys.version_info.minor}/LICENSE.txt',
                    dest/'Python-LICENSE.txt')
    packages = (HERE / 'requirements.txt').read_text().splitlines()
    if reading:
        packages.extend((HERE/'reading-requirements.txt').read_text().splitlines())
    for line in packages:
        if '==' not in line:
            continue
        pkg, version = line.split('==')
        dist = importlib.metadata.distribution(pkg)
        if dist.version != version:
            raise RuntimeError(f'Build with desktop/requirements.txt ({pkg})')
        for item in dist.files or []:
            if not re.search(r'(?:licen[sc]e|copyright|notice)', str(item), re.I):
                continue
            src = dist.locate_file(item)
            if src.is_file() and src.suffix not in ('.pyc', '.py'):
                target = dest / pkg / str(item).replace('../','')
                target.parent.mkdir(exist_ok=True, parents=True)
                shutil.copyfile(src, target)


def checksum(path):
    return sha256(path.read_bytes()).hexdigest()
