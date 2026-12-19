"""Finish a synthetic lecture through the same confirmation API as a student."""
import server as app


def complete_lecture(c):
    current = app.get_course(c['id'])
    assert current['demo'], 'Only use this fixture with offline examples'
    for block in current['blocks']:
        if block['id'] not in current['completed']:
            payload = {'block_id': block['id']}
            app.course_command(current['id'], 'lesson', payload)
            current = app.course_command(current['id'], 'complete', payload)
    return current
