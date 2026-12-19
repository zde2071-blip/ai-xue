import unittest

from exam_practice import clean_papers, clean_review, grade, public_paper


def question(kind='single', answer=None, **kwargs):
    return {'type': kind, 'prompt': 'Question', 'options': ['A', 'B', 'C'],
            'answer': answer, **kwargs}


def paper(*questions, title='Exam'):
    return clean_papers([{'source': 'book', 'title': title, 'questions': list(questions)}], {'book'})[0]


class CleanPapersTests(unittest.TestCase):
    def test_requires_list_and_known_source(self):
        with self.assertRaises(ValueError):
            clean_papers({}, {'book'})
        self.assertEqual(clean_papers([{'source': 'other', 'title': 'Exam', 'questions': [question()]}], {'book'}), [])

    def test_choice_keys_and_invalid_indices(self):
        for kind, raw, expected in (
                ('single', [0], [0]), ('single', [0, 1], []), ('single', [0, 0], []),
                ('multiple', [2, 0, 2], [0, 2]), ('multiple', [True], []),
                ('single', [False], []), ('multiple', [-1], []), ('multiple', [1, 3], [])):
            with self.subTest(kind=kind, raw=raw):
                self.assertEqual(paper(question(kind, raw))['questions'][0]['answer'], expected)

    def test_invalid_questions_skipped_and_nonchoice_options_removed(self):
        rows = paper(question(options=['only']), question(options=['', 'B']), question('unknown'),
                     question(prompt=' '), question('blank', [' ok ', 'ok', '', 1, 'yes']),
                     question('written', ['sample']))['questions']
        self.assertEqual([(q['type'], q['options'], q['answer']) for q in rows],
                         [('blank', [], ['ok', 'yes']), ('written', [], [])])

    def test_written_answer_surfaces_preserve_the_requested_format(self):
        for kind in ('essay', 'code', 'math', 'diagram', 'table', 'text'):
            with self.subTest(kind=kind):
                alias = paper(question(kind))['questions'][0]
                explicit = paper(question('written', format=kind))['questions'][0]
                self.assertEqual(alias, explicit)
                self.assertEqual((alias['type'], alias['format'], alias['options']), ('written', kind, []))

    def test_clipping_and_collection_limits(self):
        q = question('single', [0], prompt='p' * 12001, options=['x' * 3001] * 13, explanation='e' * 4001)
        blank = question('blank', ['v' * 1001] + list(map(str, range(20))))
        result = paper(q, blank, *[question()] * 149, title='t' * 161)
        self.assertEqual((len(result['title']), len(result['questions'])), (160, 150))
        first, second = result['questions'][:2]
        self.assertEqual([len(first[k]) for k in ('prompt', 'explanation', 'options')], [12000, 4000, 12])
        self.assertEqual(first['options'], ['x' * 3000] * 12)
        self.assertEqual(second['answer'], ['v' * 1000] + list(map(str, range(19))))
        rows = [{'source': 'book', 'title': str(i), 'questions': [q]} for i in range(21)]
        self.assertEqual([p['title'] for p in clean_papers(rows, {'book'})], list(map(str, range(20))))

    def test_ids_are_stable_and_version_tracks_content(self):
        original = paper(question(answer=[0]), question(answer=[1]))
        self.assertEqual(original, paper(question(answer=[0]), question(answer=[1])))
        changed = paper(question(answer=[1]), question(answer=[1]), title='EXAM')
        self.assertEqual(changed['id'], original['id'])
        self.assertNotEqual(changed['version'], original['version'])
        ids = [q['id'] for q in changed['questions']]
        self.assertEqual(ids, [q['id'] for q in original['questions']])
        self.assertEqual(len(set(ids)), 2)

    def test_public_paper_hides_key_without_mutating_private_copy(self):
        private = paper(question(answer=[2], explanation='because'))
        public = public_paper(private)
        self.assertEqual(public['questions'], [{k: private['questions'][0][k] for k in ('id', 'type', 'options', 'prompt')}])
        self.assertEqual(private['questions'][0]['answer'], [2])
        self.assertEqual(private['questions'][0]['explanation'], 'because')


class ReviewTests(unittest.TestCase):
    def test_optional_and_empty_entries(self):
        self.assertEqual(clean_review(None, {'q'}), {})
        self.assertEqual(clean_review({'q': {'note': '  ', 'starred': False}}, {'q'}), {})
        entry = {'note': 'n' * 4000, 'starred': False}
        self.assertEqual(clean_review({'q': entry, 's': {'starred': True}}, {'q', 's'}),
                         {'q': entry, 's': {'note': '', 'starred': True}})

    def test_rejects_invalid_review(self):
        for review in ([], {'other': {}}, {'q': []}, {'q': {'note': 4}}, {'q': {'note': 'n' * 4001}},
                       {'q': {'starred': 0}}, {'q': {'starred': 'false'}}):
            with self.subTest(review=review), self.assertRaises(ValueError):
                clean_review(review, {'q'})


class GradeTests(unittest.TestCase):
    def test_normalized_answers_ungraded_and_summary(self):
        exam = paper(question('blank', ['wrong', 'strasse a']), question('multiple', [0, 2]),
                     question('written'), question(answer=[1]), question())
        blank, multiple, written, skipped, no_key = [q['id'] for q in exam['questions']]
        result = grade(exam, {blank: '  Straße\t　Ａ ', multiple: [2, 0, 2], written: 'essay', no_key: [1]})
        self.assertEqual([q['correct'] for q in result['questions']], [True, True, None, False, None])
        self.assertEqual(result['questions'][1]['response'], [0, 2])
        self.assertEqual((result['correct'], result['graded'], result['answered']), (2, 3, 4))

    def test_invalid_choice_submissions(self):
        for kind, value in (('single', [True]), ('multiple', [False]), ('single', [0, 1]),
                            ('multiple', [-1]), ('multiple', [3]), ('single', 1)):
            exam = paper(question(kind, [0]))
            with self.subTest(kind=kind, value=value), self.assertRaises(ValueError):
                grade(exam, {exam['questions'][0]['id']: value})

    def test_invalid_answer_sheet_or_nontext_response(self):
        exam = paper(question('blank', ['a']))
        for answers in ([], {'unknown': 'a'}, {exam['questions'][0]['id']: ['a']}):
            with self.subTest(answers=answers), self.assertRaises(ValueError):
                grade(exam, answers)
