"""Build a self-contained, inspectable gallery from browser runs and the Mac test."""
import base64
import json
from pathlib import Path
import struct


HERE = Path(__file__).resolve().parent
BUILD = HERE.parent / 'build'
SIZES = {390:844, 768:1024, 1060:650, 1280:800, 1440:900}
COMPACT = {'four','materials','file-order','info','assessment','notices','filters','note','discussion','papers','sources','pick-papers','library',
           'simulation','answer-card','result','notebook','review','select-school','empty-calendar','browser','add-exam'}
GROUPS = [
    ('从考试开始', [
        ('four', '考试日历', '上下滚动看前后日期，点箭头中间的「今天」回到本周。只在考前 1、3、7 天显示色块。'),
        ('empty-calendar', '首次打开', '没有考试时可以从学校同步或手动添加。'),
        ('add-exam', '手动添加', '课程代码和考试名称必填。日期可以留空，其他资料稍后在考试详情补充。'),
        ('agenda', '全部考试', '需要看更远或日期待定的场次时，再打开列表。'),
        ('month', '月视图', '从自然月开始，上下滚动可以跨月连续查看，星期栏固定。'),
        ('info', '详情 · 安排', '点左上角考试名打开详情。先看日期、时间、考场和座位。'),
        ('assessment', '详情 · 考核', '在弹窗顶部切到考核，查看范围、题型、分值和依据。'),
        ('notices', '详情 · 通知', '先列本场通知，其他场次和未注明场次的消息折叠在下方。'),
        ('other-notices', '同课其他通知', '从随堂测验里展开期末通知，可以查看原文。'),
        ('other-preview', '核对场次', '期末通知不能确定属于随堂测验，预览时所有字段保持未选。'),
        ('evidence', '核对考试要求', '粘贴老师的邮件或导入手册，逐项对照旧值和原文。只应用确认过的字段。'),
        ('formula', '复习完成度', '初始按课程复习和练习复盘各占一半。相同的题重做多次只计一次，正确率单独看。'),
        ('day', '日视图', '用当前时间线对照今天的考试时段。点考试进入该场次。'),
        ('week', '周视图', '从周一到周日逐列查看考试。跨周后可以一键回到今天。'),
        ('year', '年视图', '十二个月同屏。点考试日期进入场次，点月份进入月视图。'),
    ]),
    ('学习', [
        ('materials', '本场复习目录', '按周排列。学过的课件直接读笔记，原件收在右侧文件图标里。本场已复习和课程已学过各自记录。'),
        ('file-order', '目录分类', '先点周次再点课堂类型，就能逐周展开 Lecture 和 Tutorial。再点一次取消该层，全部取消就平铺文件。'),
        ('lesson-scope', '调整课件范围', '按考试周次自动筛选，手动增减本场要复习的课件。其他场次的记录保持原样。'),
        ('filters', '快速筛选', '只看第 3 周的 Tutorial。也可以按复习状态或关键词查找。'),
        ('study', '逐块学习', '原课件默认收起。右侧看知识块，由学生确认学完。'),
        ('side-by-side', '对照原课件', '需要时打开左侧原件，学习位置不变。'),
        ('tutorial', '练习课讲解', '在课件页点「查看总览」。总览中点「开始第 1 题」进入讲解。'),
        ('question-restored', '保留未发的提问', '从练习回到同一份课件，草稿和附件都在。发送成功或离开本场后清空。'),
        ('note', '阅读整份笔记', '主动打开后计为本场已复习，右上角可撤销。课程笔记和复盘笔记都在右上角编辑、导出。'),
        ('selection', '划词工具', '选中文本显示荧光笔、下划线和当前设备支持的语言工具。'),
        ('source-from-note', '回看原课件', '从笔记打开原件，右上角「返回笔记」回到原文。'),
        ('note-restored', '接着阅读', '切回笔记时回到本场上次主动阅读的位置，保留手动设置的待复习状态。'),
        ('discussion', '保留完整追问', '左右排列原始问答。齿轮里可以压缩、编辑或恢复原始对话，底部可以继续提问。'),
        ('original', '查看原件', '单独查看原件，选择这份材料的笔记类型，或沿原路回到学习。'),
    ]),
    ('练习', [
        ('papers', '试卷目录', '每一行是一套卷。选中做过的卷子，查看历次答卷或复盘笔记。'),
        ('empty-papers', '空目录', '移出最后一套试卷后，原件和历次答卷依然保留。重新添加即可接着复盘。'),
        ('sources', '添加试卷', '点目录里的加号，选择真题、老师样卷、课堂习题或 AI 仿真。'),
        ('pick-papers', '同类多选', '同一来源可添加多套。已经添加的卷子会标出来。'),
        ('generate-while-selected', '已选时继续组卷', '选了两套真题，仍可从课件组卷或选择生成新卷。切换来源不会调用 AI。'),
        ('selection-restored', '收起保留勾选', '重新打开加号菜单即可接着选，添加或清空后结束。'),
        ('library', '跨来源选卷', '选完一次加入目录。新卷从第一题开始，选中答案就进入作答。'),
        ('classroom-compose', '按课件组卷', '所选课件可以合并组卷，也可以每份课件各组一套。此处用两份示例课件分别提取原题。'),
        ('classroom', '课堂习题', '从所选课件中提取原题，也可以手动录题。可以按题练或整套练。'),
        ('before-connection', '未连接时先选卷', '可以先选好范围、参考卷和套数。从本机 AI 设置返回时保留选择，仍要点生成才会提交。'),
        ('simulation', '按需组卷', '选参考卷和套数，再按需要加入课堂原题和资料。点击生成后才调用 AI。'),
        ('two-sets', '两套仿真卷', '在同一批选题条件下分别保存两套，可以各自开始、续做和复盘。此处使用离线示例。'),
        ('mixed-set', '核对组题结果', '选择单练选择题后，八道题中有一道课堂原题。展开依据核对出处。此处使用离线模拟的 AI 回复。'),
        ('select-questions', '只做上次的错题', '也可以筛出错过两次、存疑、翻译过的题目，或按部分和考点自己挑选。'),
        ('answer-card', '答题卡', '在题号旁展开，直接跳到前后题或存疑题。'),
        ('mark', '选词与标记', '荧光和下划线只留在题面。翻译和存疑还会进入复盘。作答时不给解题步骤。'),
        ('code', '代码作答', '直接在软件里写代码并保存缩进。这里不执行学生代码。'),
        ('sheet-parts', '按原卷分段', '根据本场题量预填答题卡。可以调整顺序、题量、选项数和作答方式，原卷留在电脑上。'),
        ('paper-original', '原卷预览', '完整显示 PDF，原卷文件与每次答卷分开保存。'),
        ('mock', '在原卷上圈画', '用样卷框选单词、写下疑问并作答。这是缩放、刷新并恢复草稿后的界面。'),
        ('annotated', '找回答题痕迹', '交卷后在右侧原卷看到同一处圈画，左侧保留作答、疑问和自评入口。'),
        ('history', '答卷记录', '按时间回到每一轮作答。单题重做留在对应题目的记录里。'),
        ('result', '交卷后核对', '作答结束后，才能看到参考答案、解析和复盘工具。'),
        ('review', '逐题复盘', '逐题核对自己的答案。右边可以对照课件或笔记，写下错因并关联原文。'),
        ('mistakes', '错题复练', '区分独立做对、提示后做对、看懂了解析和仍需练习。'),
        ('retry', '独立重做', '旧答卷和痕迹保留在历史里，本次从空白题面开始。'),
    ]),
    ('笔记', [
        ('notebook', '自动收纳', '课程和复盘笔记各有预设文件夹。目录分类可以调整显示层级，保留笔记的原位置和答卷链接。'),
        ('paused-note', '还有一份草稿', '重做期间暂时收起同卷的复盘笔记。点击继续作答，交卷后可查看原记录。'),
        ('recap', '复盘笔记', '按考点、错因和读题难点汇总，右侧可以回到具体答卷和题号。'),
        ('organize', '用自然语言整理', '选择要处理的笔记，要求 AI 将跨笔记词汇单独汇成一篇。'),
        ('organize-preview', '先预览整理建议', '用离线测试回复演示新建词汇笔记。确认前，目录和原文不会变化。'),
        ('organized', '整理后的目录', '词汇文件夹和新笔记已出现，两篇原笔记仍在原位。'),
    ]),
    ('本机 AI 与模板', [
        ('ai', '本机 AI 服务', '自动检查支持的本机客户端与模型。这里使用隔离的离线测试进程。'),
        ('templates', '讲解方式', '设置知识点总结、练习讲解或自定义的学习方式。'),
        ('notes-prompt', '笔记整理', '每类笔记有自己的整理提示词。完整讨论作为旁注保留。'),
        ('defaults', '课堂默认值', '为 Lecture、Tutorial 等课堂选择默认讲法，单份原件也能独立调整。'),
    ]),
    ('学校连接', [
        ('select-school', '首次选校', '按校名、简称和学校域名搜索。确认后，下一次可以直接检查更新。'),
        ('school', '学校设置', '管理当前学校和连接偏好。正式连接使用桌面客户端。'),
        ('stage', '同步进度', '模拟客户端回调。当前步骤自动推进，可跳过或取消。'),
        ('browser', '浏览器提示', '普通浏览器没有原生学校窗口，提示改用客户端或手动添加。'),
        ('timeout', '窗口未响应', '模拟客户端未回应。等待超时后可重试，旧请求的回包失效。'),
    ]),
    ('Mac 原生实测', [
        ('school-preview', '课程手册与考试表', '三个隔离站点共用一次模拟认证。冲突日期置顶且默认留空，可选一个来源或跳过。'),
        ('school-settings', '登录偏好', '在原生 WebKit 测试窗口中设置记住或清除登录态。清除时保留课件。'),
        ('school-closed', '主动关窗', '手动关闭验证窗口后，主界面结束等待并提供重试。'),
        ('school-network', '网络中断', '使用断网测试检查恢复入口。'),
        ('school-timeout', '启动超时', '没有收到原生窗口回应时取消旧请求，重试打开新的学校窗口。'),
    ]),
]


def capture(name, width=None):
    path = BUILD / 'qa' / (f'{width}-{name}.png' if width else f'{name}.png')
    data = path.read_bytes()
    if not data.startswith(b'\x89PNG\r\n\x1a\n') or not data.endswith(b'IEND\xaeB\x60\x82'):
        raise ValueError(f'Incomplete PNG: {path.name}')
    w, h = struct.unpack('>II', data[16:24])
    if width and (w, h) != (width, SIZES[width]):
        raise ValueError(f'Unexpected viewport: {path.name}')
    return {'width': w, 'height': h, 'src': 'data:image/png;base64,' + base64.b64encode(data).decode('ascii')}


def build():
    frames = []
    for group, entries in GROUPS:
        for key, title, caption in entries:
            native = group == 'Mac 原生实测'
            sizes = {'mac': capture(key)} if native else {w: capture(key, w) for w in SIZES
                     if w in (1280,1440) or ((w>820 or key in COMPACT) and (BUILD/'qa'/f'{w}-{key}.png').exists())}
            frames.append(dict(key=key, group=group, title=title, caption=caption, sizes=sizes))
    assert len({row['key'] for row in frames}) == len(frames)
    template = (HERE / 'gallery.html').read_text()
    icon = (HERE.parents[1] / 'web' / 'favicon.svg').read_bytes()
    template = template.replace('@@ICON@@', 'data:image/svg+xml;base64,' + base64.b64encode(icon).decode('ascii'))
    payload = json.dumps(frames, ensure_ascii=False, separators=(',', ':')).replace('<', '\\u003c')
    assert template.count('@@FRAMES@@') == 1
    target = BUILD / 'AI-Xue-preview.html'
    target.write_text(template.replace('@@FRAMES@@', payload))
    print(f'PASS {len(frames)} scenes, {sum(len(f["sizes"]) for f in frames)} original PNGs, {target}')


if __name__ == '__main__':
    build()
