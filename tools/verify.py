"""Run the same isolated core checks locally, before push, and in CI."""
import os
from pathlib import Path
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
CHECKS = [
    # Keep files, credentials and requests inside their authorised boundaries.
    'calendar_ssrf.CalendarConnectionTests',
    'security_concurrency.SecurityConcurrency.test_course_directory_and_lesson_must_resolve_inside_vault',
    'security_concurrency.SecurityConcurrency.test_preparation_rejects_external_material_before_download_export_or_model',
    'import_boundaries.ImportBoundaries.test_archive_symlinks_refused_for_read_and_publish',
    'import_boundaries.ImportBoundaries.test_failed_course_publish_leaves_no_source_or_record',
    'agent_selection.APIChoice.test_errors_do_not_echo_credentials_or_replace_active_connection',
    'agent_selection.APIChoice.test_invalid_urls_and_private_dns_are_rejected_before_connection',
    'study_chat.StudyChat.test_closed_paper_also_hides_derived_chats_notes_and_questions',
    'workflow.LearningWorkflow.test_http_origin_and_path_guard',
    'workflow.LearningWorkflow.test_credentials_are_rejected',
    # Preserve drafts, manual edits and progress across failures or concurrent changes.
    'study_chat.StudyChat.test_external_changes_do_not_publish_stale_turns',
    'file_operations_recovery.FileRecovery.test_conflict_preserves_both_files',
    'file_operations_recovery.FileRecovery.test_restore_rejects_tampered_payload',
    'file_operations_recovery.FileRecovery.test_restore_finishes_after_payload_move',
    'security_concurrency.SecurityConcurrency.test_academic_update_reads_progress_under_course_lock',
    'exam_store.ExamCases.test_manual_edit_and_clear_are_protected_and_stale_merge_fails',
    'exam_store.ExamCases.test_broken_or_empty_exam_file_is_never_replaced',
    # Use the actual HTTP handler and synthetic course data.
    'http_e2e.HttpJourneys.test_learn_create_note_edit_and_resolve_conflict',
    'http_e2e.HttpJourneys.test_generate_submit_and_reopen_graded_exam',
]


def main():
    with tempfile.TemporaryDirectory() as tmp:
        env = dict(os.environ, STUDY_VAULT=str(Path(tmp) / 'vault'),
                   STUDY_CONFIG_DIR=str(Path(tmp) / 'config'), PYTHONDONTWRITEBYTECODE='1')
        def run(*args):
            subprocess.run(args, cwd=ROOT, env=env, check=True)

        run(sys.executable, '-m', 'unittest', '-q', *('tests.test_' + name for name in CHECKS))
        run('node', '--check', 'web/app.js')
        run('node', '--test', 'tests/test_app_version_conflict.cjs')


if __name__ == '__main__':
    main()
