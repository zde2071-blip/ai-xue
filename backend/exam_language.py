"""Short exam directions and context-dependent readings. No answer or scoring data."""
import re
import unicodedata


# A general dictionary often gives the noun or everyday sense of an instruction.
# Use these readings only for a selected term, never to complete a question.
_DIRECTIONS = {
    'account for': '解释……的原因',
    'assess': '评估',
    'calculate': '计算',
    'comment on': '就……作出评论',
    'compare and contrast': '比较异同',
    'critically evaluate': '批判性地评估',
    'define': '给出定义',
    'derive': '推导',
    'determine': '确定，求出',
    'discuss': '讨论',
    'explain': '解释，说明',
    'find': '求出',
    'give reasons': '给出理由',
    'given': '已知，给定的',
    'illustrate': '举例或用图说明',
    'justify': '给出理由，论证',
    'outline': '概述',
    'prove': '证明',
    'show that': '证明……成立',
    'state': '写出，说明',
    'state whether': '指出是否……',
    'verify': '验证',
    'work out': '求出，算出',
    'write down': '写出',
}
_PHRASES = {
    'given that': '已知……，在……条件下',
    'if and only if': '当且仅当',
    'hence': '由此，因此',
    'hence or otherwise': '利用上述结果或其他方法',
    'in terms of': '用……表示，就……而言',
    'with respect to': '关于，相对于',
    'at least': '至少',
    'at most': '至多',
    'without replacement': '不放回地',
    'with replacement': '有放回地',
    'conditional probability': '条件概率',
    'mutually exclusive': '互斥的',
    'reflexive relation': '自反关系',
    'equivalence relation': '等价关系',
    'rate of return': '收益率，回报率',
    'present value': '现值',
    'net present value': '净现值',
    'opportunity cost': '机会成本',
    'cash flow': '现金流',
}
_SENSES = (
    (r'\b(?:probabilit(?:y|ies)|events?|bayes|independen(?:t|ce)|likelihood|odds)\b|\bp\s*\(',
     {'given':'在……条件下，已知', 'conditional':'有条件的，条件的', 'independent':'独立的',
      'event':'事件', 'sample space':'样本空间', 'expectation':'期望值'}),
    (r'\b(?:relations?|equivalence|ordered pairs?)\b',
     {'reflexive':'自反的', 'transitive':'传递的', 'symmetric':'对称的', 'antisymmetric':'反对称的'}),
    (r'\b(?:functions?|mappings?|codomain|pre[- ]?images?)\b',
     {'injective':'单射的', 'surjective':'满射的', 'bijective':'双射的', 'domain':'定义域', 'codomain':'陪域',
      'range':'值域', 'inverse':'逆，反函数'}),
    (r'\b(?:investments?|portfolio|bonds?|principal|compound interest|loans?|dividends?|cash flows?)\b',
     {'interest':'利息', 'return':'收益，回报', 'returns':'收益，回报', 'principal':'本金', 'yield':'收益率'}),
    (r'\b(?:functions?|method|program|python|java|implementation|integer|algorithm|array)\b',
     {'return':'返回', 'argument':'参数，实参', 'arguments':'参数，实参', 'loop':'循环'}),
)


def normalized(text):
    return ' '.join(unicodedata.normalize('NFKC',text).lower().split())


def term(quote, passage):
    if len(quote)>80:
        return ''
    key = normalized(quote).strip('.,;:?!“”"')
    if not key:
        return ''
    if key in _PHRASES:
        return _PHRASES[key]
    if key not in _DIRECTIONS and not any(key in terms for _,terms in _SENSES):
        return ''
    context = normalized(passage)
    # Distinguish "State the result" from "the state of the system".
    if key in _DIRECTIONS and re.search(
            r'(?:^|[.!?;:)]\s*|\b(?:please|briefly|then|and|also)\s+)'+re.escape(key)+r'\b',context):
        return _DIRECTIONS[key]
    senses = {terms[key] for pattern,terms in _SENSES if key in terms and re.search(pattern,context)}
    return next(iter(senses)) if len(senses)==1 else ''
