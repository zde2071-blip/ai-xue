"""Reversible per-file operations; notes and discussion links keep stable IDs."""
import errno
import hashlib
import os
import re
import shutil
from pathlib import Path

class Files:
    def __init__(self,host):self.h=host
    def call(self,key,*args,**kwargs):return self.h[key](*args,**kwargs)
    def fail(self,text,status=400):raise self.h['Problem'](text,status)
    def base(self):return self.call('library_path','.回收站')
    @staticmethod
    def digest(path):
        if path.is_symlink() or not path.is_file():
            return ''
        result = hashlib.sha256()
        with path.open('rb') as source:
            for block in iter(lambda: source.read(1024 * 1024), b''):
                result.update(block)
        return result.hexdigest()

    @staticmethod
    def version(item, digest):
        if not digest:
            return ''
        fields = (item['title'], item['filename'], item['relative_path'], digest)
        return 'v2-' + hashlib.sha256(chr(0).join(fields).encode()).hexdigest()

    def snapshot(self, item):
        return self.version(item, self.digest(self.call('library_path', item['relative_path'])))

    def checked_name(self,raw,item):
        if not isinstance(raw,str):self.fail('请输入名称。')
        name=raw.strip()
        if not name or name in ('.','..') or len(name)>150 or re.search(r'[/\\\x00-\x1f]',name):self.fail('名称不能包含斜杠、换行或特殊路径。')
        if item.get('note_id'):return name[:-3] if name.lower().endswith('.md') else name
        suffix=Path(item['filename']).suffix
        if not Path(name).suffix:name+=suffix
        if Path(name).suffix.lower()!=suffix.lower():self.fail('请保留原文件的扩展名。')
        return name
    def manage(self, data):
        self.reconcile()
        item = self.call('find_library_item', data.get('id'))
        action = data.get('action')
        if action not in ('rename', 'trash'):
            self.fail('不支持这个文件操作。')
        with self.call('course_lock', item.get('course_id') or 'library-files'), self.h['LOCK']:
            item = self.call('find_library_item', item['id'])
            digest = self.digest(self.original_path(item))
            if not digest:
                self.fail('文件不存在，请刷新后重试。', 404)
            # Older library previews returned the raw content hash.
            tokens = (self.version(item, digest), digest)
            for key in ('version', 'etag'):
                if key in data and data[key] not in tokens:
                    self.fail('文件已被修改，请刷新后重试。', 409)
            if action == 'rename':
                return self.rename(item, data, digest)
            return self.trash(item, digest)

    def new_ticket(self, item, digest, status, **details):
        directory = self.base() / self.call('uid')
        directory.mkdir(parents=True, exist_ok=False)
        ticket = dict(id=directory.name, item_id=item['id'], title=item['title'],
                      course_id=item.get('course_id', ''), relative_path=item['relative_path'],
                      sha256=digest, created_at=self.call('now'), status=status, **details)
        self.call('write_json', directory / 'ticket.json', ticket)
        return directory, ticket

    def status(self, directory, ticket, status):
        ticket['status'] = status
        self.call('write_json', directory / 'ticket.json', ticket)

    def move(self, source, target, digest):
        # link and exclusive create both fail atomically for an occupied name.
        try:
            os.link(source, target, follow_symlinks=False)
        except OSError as exc:
            if exc.errno != errno.EXDEV:
                raise
            with source.open('rb') as reader, target.open('xb') as writer:
                shutil.copyfileobj(reader, writer)
                writer.flush()
                os.fsync(writer.fileno())
        if self.digest(target) != digest or self.digest(source) != digest:
            self.fail('文件内容已变化，已保留两处文件。', 409)
        source.unlink()

    def transfer(self, directory, ticket, source, target, collision_status):
        try:
            self.move(source, target, ticket['sha256'])
        except FileExistsError:
            self.status(directory, ticket, collision_status)
            self.fail('目标位置已有同名文件。', 409)
        expected = {'pending': 'ready', 'restoring': 'restored', 'renaming': 'renamed'}[ticket['status']]
        self.reconcile_ticket(directory, ticket)
        if ticket['status'] != expected:
            self.fail('操作存在冲突，请检查两处文件。', 409)

    def rename(self, item, data, digest):
        name = self.checked_name(data.get('name'), item)
        if item.get('note_id') or item['id'] == 'source-' + item.get('course_id', ''):
            course = self.call('get_course', item['course_id'])
            if item.get('note_id'):
                note = next(n for n in course['notes'] if n['id'] == item['note_id'])
                note['title'] = name
            else:
                course['source_name'] = name
            self.call('save_course', course)
        else:
            source = self.call('library_path', item['relative_path'])
            target = source.with_name(name)
            relative = str(target.relative_to(self.h['VAULT'].resolve()))
            index = self.call('library_index')
            entry = next((x for x in index['assets'] if x['id'] == item['id']), None)
            if entry is None:
                entry = {k:v for k,v in item.items() if k not in ('path', 'available', 'size')}
            asset = dict(entry, title=name, filename=name, relative_path=relative)
            if source == target:
                self.save_renamed_asset(index, asset)
            else:
                directory, ticket = self.new_ticket(item, digest, 'renaming', asset=asset)
                self.transfer(directory, ticket, source, target, 'cancelled')
        return {'item': self.call('find_library_item', item['id'])}

    def save_renamed_asset(self, index, asset):
        index['assets'] = [x for x in index['assets'] if x['id'] != asset['id']]
        index['assets'].append(asset)
        self.call('write_json', self.h['VAULT'] / 'library.json', index)

    def trash(self, item, digest):
        source = self.call('library_path', item['relative_path'])
        index = self.call('library_index')
        note = None
        if item.get('note_id'):
            course = self.call('get_course', item['course_id'])
            note = next(n for n in course['notes'] if n['id'] == item['note_id'])
        directory, ticket = self.new_ticket(
            item, digest, 'pending', payload='payload', note=note,
            asset=next((x for x in index['assets'] if x['id'] == item['id']), None),
            metadata=index['metadata'].get(item['id']))
        self.transfer(directory, ticket, source, directory / 'payload', 'conflict')
        return {'trashed': ticket['id'], 'title': item['title']}

    def update_membership(self, ticket, restoring):
        ident = ticket['item_id']
        note = ticket.get('note')
        if note:
            course = self.call('get_course', ticket['course_id'])
            present = any(n['id'] == note['id'] for n in course['notes'])
            if restoring and not present:
                course['notes'].append(note)
                course['notes'].sort(key=lambda n: n['created_at'])
                self.call('save_course', course)
            elif not restoring and present:
                course['notes'] = [n for n in course['notes'] if n['id'] != note['id']]
                self.call('save_course', course)
        index = self.call('library_index')
        if restoring:
            asset = ticket.get('asset')
            if asset and not any(x['id'] == ident for x in index['assets']):
                index['assets'].append(asset)
            if ticket.get('metadata') is None:
                index['metadata'].pop(ident, None)
            else:
                index['metadata'][ident] = ticket['metadata']
        else:
            index['assets'] = [x for x in index['assets'] if x['id'] != ident]
            index['metadata'].setdefault(ident, {})['trashed'] = ticket['id']
        self.call('write_json', self.h['VAULT'] / 'library.json', index)

    def original_path(self, ticket):
        relative = ticket['relative_path']
        target = self.h['VAULT'].resolve() / relative
        allowed = (self.call('folder', ticket['course_id']) if ticket.get('course_id')
                   else self.h['VAULT'] / '未归档')
        if (target != self.call('library_path', relative) or
                not target.is_relative_to(allowed.resolve()) or
                target.suffix.lower() not in self.h['LIBRARY_EXTENSIONS']):
            self.fail('文件路径无效。', 403)
        return target

    def reconcile_ticket(self, directory, ticket):
        state = ticket['status']
        try:
            source = self.original_path(ticket)
        except self.h['Problem']:
            # An external replacement may now resolve outside the allowed directory.
            self.status(directory, ticket, 'conflict')
            return
        target = directory / 'payload'
        if state == 'renaming':
            target = source.with_name(ticket['asset']['filename'])
            if target == source or target != self.h['VAULT'].resolve() / ticket['asset']['relative_path']:
                self.status(directory, ticket, 'conflict')
                return
        elif state == 'restoring':
            source, target = target, source
        source_exists = os.path.lexists(source)
        if source_exists and not os.path.lexists(target):
            if state == 'pending' and set(directory.iterdir()) == {directory / 'ticket.json'}:
                (directory / 'ticket.json').unlink()
                directory.rmdir()
            else:
                self.status(directory, ticket, 'ready' if state == 'restoring' else 'cancelled')
            return
        digest = ticket['sha256']
        if not digest or self.digest(target) != digest:
            self.status(directory, ticket, 'conflict')
            return
        if source_exists:
            # A crash between link and unlink leaves two names for the same inode.
            # Separate inodes could be an external copy, even with identical bytes.
            if source.is_symlink() or not source.samefile(target):
                self.status(directory, ticket, 'conflict')
                return
            source.unlink()
        if state == 'renaming':
            self.save_renamed_asset(self.call('library_index'), ticket['asset'])
            self.status(directory, ticket, 'renamed')
        else:
            restoring = state == 'restoring'
            self.update_membership(ticket, restoring)
            self.status(directory, ticket, 'restored' if restoring else 'ready')

    def directories(self):
        base = self.base()
        return [d for d in base.iterdir() if not d.is_symlink() and d.is_dir()] if base.exists() else []

    def read_ticket(self, directory):
        path = directory / 'ticket.json'
        if path.is_symlink():
            return {}
        try:
            ticket = self.call('read_json', path)
        except (ValueError, FileNotFoundError):
            return {}
        return ticket if isinstance(ticket, dict) and ticket.get('id') == directory.name else {}

    def reconcile(self):
        active = ('pending', 'restoring', 'renaming')
        for directory in self.directories():
            ticket = self.read_ticket(directory)
            if ticket.get('status') not in active:
                continue
            with self.call('course_lock', ticket.get('course_id') or 'library-files'), self.h['LOCK']:
                ticket = self.read_ticket(directory)
                if ticket.get('status') in active:
                    self.reconcile_ticket(directory, ticket)

    def listing(self):
        self.reconcile()
        result = []
        for directory in self.directories():
            ticket = self.read_ticket(directory)
            state = ticket.get('status')
            if state == 'conflict' or (state == 'ready' and (directory / 'payload').is_file()):
                result.append({k:ticket[k] for k in ('id', 'title', 'created_at', 'status')})
        return {'items': sorted(result, key=lambda t:t['created_at'], reverse=True)}

    def restore(self, data):
        identity = self.call('valid_id', data.get('id'))
        self.reconcile()
        directory = self.base() / identity
        ticket = {} if directory.is_symlink() else self.read_ticket(directory)
        if not ticket:
            self.fail('没有找到这份回收站文件。', 404)
        with self.call('course_lock', ticket.get('course_id') or 'library-files'), self.h['LOCK']:
            ticket = self.read_ticket(directory)
            if ticket.get('status') != 'ready':
                self.fail('这份文件已恢复或存在冲突。', 409)
            payload = directory / 'payload'
            digest = self.digest(payload)
            if not digest or digest != ticket.get('sha256'):
                self.fail('回收站文件校验失败。', 409)
            for key in ('version', 'etag'):
                if key in data and data[key] != digest:
                    self.fail('回收站文件版本已变化。', 409)
            target = self.original_path(ticket)
            if os.path.lexists(target):
                self.fail('原位置已有同名文件。', 409)
            if ticket.get('note'):
                course = self.call('get_course', ticket['course_id'])
                if any(n['id'] == ticket['note']['id'] for n in course['notes']):
                    self.fail('这份笔记已存在。', 409)
            target.parent.mkdir(parents=True, exist_ok=True)
            self.status(directory, ticket, 'restoring')
            self.transfer(directory, ticket, payload, target, 'ready')
            return {'restored': ticket['item_id']}
