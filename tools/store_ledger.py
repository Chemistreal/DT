#!/usr/bin/env python3
"""이 브라우저에 **무엇을 남기는지** 적어 두고, 늘어나면 한 번 묻게 한다.

왜 이 자가 있나
---------------
통합 셸(exam/hub.html)에는 저장 자리를 다섯 칸으로 적어 두고 그 목록을
검사가 지킨다. 새 칸이 생기면 빨간불이 켜지고, 사람이 **"이건 앱 자료가
아니라 이 브라우저의 취향인가"** 를 한 번 묻게 된다. 실제로 그 물음 덕에
넛지 기록에서 학생 이름을 빼고 해시만 남기기로 정했다.

이 저장소에는 그 목록이 없었다. 지금 재어 보니 일곱 칸이고, 일곱 다
**지워도 남의 기록이 안 깨지는 것들**이다. 그 사실을 적어 둔다 — 적어 두지
않으면 여섯 달 뒤에 여덟 번째 칸이 조용히 생긴다.

    dt_admtok        선생님 로그인 표. 지우면 다시 로그인하면 된다
    dt_admgate       관리 화면 첫 문고리. 위와 같다
    dt_stucode       학생이 마지막에 넣은 코드. 다시 치면 된다
    dt_hw_round      숙제 채점판에서 보던 회차. 화면의 기억일 뿐이다
    dt_absov         미응시 표시를 손으로 덮어 둔 것. **선생님 판단이 담긴다**
    dt_pending_hide_v1  할 일 목록에서 접어 둔 줄. 취향이다
    chemistreal_session_v1  마지막에 보던 학생·회차. 취향이다
    chemistreal_grader_v1 · chemistreal_itemstats_v1  채점판 작업 중 상태

⚠ 성적·명단 같은 **남의 기록은 시트에 있고 여기 안 남는다.** 그 성질이
  이 앱이 "브라우저를 비워도 아무것도 안 잃는" 까닭이다. 그것만은 지킨다.

    python3 tools/store_ledger.py           # 지금 쓰는 칸
    python3 tools/store_ledger.py --check   # 적어 둔 것 말고 새 칸이 생기면 빨간불
"""
import collections
import glob
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# 적어 둔 칸. **늘어날 수는 있지만 늘 때마다 여기를 고치게 한다.**
KNOWN = {
    # 2026-12-10: 관리 열쇠(서버 스크립트 속성 DT_ADMIN_KEY)를 정하면 서버가 전체 기록·쓰기를 needToken 으로 거절하고,
    #   선생님 화면이 그때 **한 번 묻고 여기 기억한다**(점검 dt-teacher-6 — 예전에는 읽기만 하고 넣는 자리가 없어서
    #   서버를 잠그면 화면이 영영 막혔다). 지우면 다음에 한 번 다시 묻는다.
    'dt_admtok': '관리 열쇠 · 서버가 잠겼을 때 한 번 묻고 기억한다',
    'dt_admgate': '관리 화면 첫 문고리',
    'dt_stucode': '학생이 마지막에 넣은 코드',
    'dt_hw_round': '숙제 채점판에서 보던 회차',
    # 2026-12-10: 손 지정 회차는 명단(시트)에 날짜와 함께 간다(점검 dt-teacher-2). 이 칸은 옛 브라우저에 남은 것을 지우기만 한다.
    'dt_absov': '옛 미응시 회차 손 지정 · 이제 시트(명단)에 · 지우기만',
    # 2026-12-10: 보낸 표시는 시트 _안내기록 에(점검 dt-teacher-5). 이 칸은 한 번 시트로 옮기고 지우기만 한다.
    'dt_pending_hide_v1': '옛 «안내함 · 숨김» · 이제 시트(_안내기록)에 · 옮기고 지우기만',
    # 재시 수기 입력에서 마지막으로 고른 과목·회차·반(점검 dt-teacher-3 ④). 화면의 기억일 뿐이다.
    'dt_retake_last': '재시 수기 입력에서 마지막으로 고른 회차·반',
    'chemistreal_session_v1': '마지막에 보던 학생·회차',
    'chemistreal_grader_v1': '채점판 작업 중 상태',
    'chemistreal_itemstats_v1': '문항 통계 작업 중 상태',
    # 설문 「화학1 돌아보기」(2026-10-04). 학생 화면(survey.html)의 'dt_survey_<설문id>' 는 내던 답의
    # 임시 사본(제출 전 새로고침 대비 · 이 자는 이름을 지어 붙이는 칸이라 못 센다). 아래는 선생님이
    # 종이 응답을 옮겨 넣던 판 — 저장이 되면 답 칸을 비운다(시트에 있는 것이 원본).
    'dt_survey_entry': '종이 설문 옮겨 넣던 답 · 저장하면 비운다',
    # 온라인 응시(exam.html) 중간 저장(2026-10-07). 창을 닫거나 새로고침해도 고른 답이 남게 —
    # 제출이 시트에 저장되면 비운다. 성적이 아니라 아직 안 낸 답안지의 사본이다.
    # 2026-12-10: 회차마다 한 칸(dt_exam_progress_v1:과목:회차 · 점검 dt-student-5). 칸이 하나라 다음 주 회차를 시작하면
    # 저장이 확인 안 된 앞 회차 답안이 덮어써졌다. 제출했는데 확인 안 된 답안은 submitted 표지를 달고 14일 남는다.
    'dt_exam_progress_v1': '온라인 응시 중 고른 답 · 회차마다 한 칸 · 저장이 확인되면 비운다',
    # 재시·채점 결과를 보냈는데 시트 저장이 확인 안 된 것(index.html · 2026-12-10 점검 dt-student-1). 예전에는 확인 전에
    # 기기 사본을 지워서, 저장이 실패한 채 창을 닫으면 재시 결과가 사라졌다. 확인되거나 서버가 거부하면 비운다 · 14일.
    # 성적의 원본은 시트다 — 이것은 아직 시트에 못 들어간 답안지의 사본이다(지우면 그 한 번을 다시 보면 된다).
    'chemistreal_unsent_v1': '보냈는데 저장이 확인 안 된 결과 · 확인되면 비운다',
    # 성적표 «서술형 연습»(report.html · 2026-10-13 선생님 결정). 학생이 화면에 써 본 답과 «답 확인» 을
    # 눌렀는지. 연습장이지 성적이 아니다 — 서버로 안 보내고 채점도 안 한다(지워도 남의 기록이 안 깨진다).
    # 칸 안의 이름은 학생 이름이 아니라 학생키 해시(FNV)다. 300칸이 넘으면 오래된 것부터 지운다.
    'dt_essay_v1': '성적표 서술형 연습에 써 본 답 · 학생키 해시로만 · 서버로 안 보낸다',
}

# 여기 있으면 안 되는 것 — 남의 기록. 시트에 있어야 한다.
FORBIDDEN = re.compile(r'roster|명단|score|성적|answers?_|응답', re.I)

# 그런데 저장소마다 사정이 다르다. DT 는 "브라우저를 비워도 아무것도 안 잃는다"
# 를 지킬 수 있다 — 성적·명단이 시트에만 있기 때문이다. exam 은 **채점을 하는
# 앱**이라 창구가 죽어도 그 자리에서 채점이 끝나야 하고, 그러려면 방금 채점한
# 것을 손에 들고 있어야 한다.
#
# 그래서 "여기 둬도 되는 것" 을 **까닭과 함께** 적을 자리를 둔다. 비워 두면
# 이 검사는 그 저장소에서 늘 빨간불이고, 늘 빨간불이면 아무도 안 본다.
# 새 칸이 여기 없이 생기면 그때는 걸린다 — 그게 이 자의 일이다.
FORBIDDEN_OK = {}

SET = re.compile(r'localStorage\.setItem\(\s*([A-Za-z_$][\w$]*|[\'"][^\'"]+[\'"])')
CONST = re.compile(r'\b(?:const|var|let)\s+(\w+)\s*=\s*([\'"][^\'"]+[\'"])')
# ⚠ **자가 거짓말한 자리.** 래퍼(`Store.set(KEY,…)`)를 풀 때 파일 안의 모든
#   `.set(…)` 호출을 훑어 이름을 맞춰 봤다. 그랬더니 배지 이름을 담은 지역
#   변수까지 저장 칸이 됐다 — exam/index.html 의
#
#       const map=[['전 문항','check'],['상위','starb'],…]
#       …  const key = 'starb';  …  x.set(key)
#
#   저장 칸 이름은 이 저장소들에서 **대문자 상수**로 둔다(KEY·ROSTER_PREFIX·
#   PAL_KEY·DHLOG…). 래퍼를 풀 때는 그것만 본다. 네 저장소로 견줘 보니
#   이 규칙으로 빠지는 것은 starb 하나뿐이고 나머지는 그대로 남는다.
#   소문자 상수에 저장 칸을 담으면 여기서 안 잡힌다 — 그때는 대문자로 옮긴다.
WRAP_NAME = re.compile(r'^[A-Z][A-Z0-9_]*$')


def keys_in(s):
    """글 한 덩이가 쓰는 저장 칸 이름들.

    파일에서 떼어 둔 까닭은 `tools/lie_check.py` 가 참·거짓 예시를 먹여
    보기 위해서다. 자를 넓히거나 좁히면 그쪽에서 걸린다."""
    names = {k: v.strip('\'"') for k, v in CONST.findall(s)}
    out = set()
    for raw in SET.findall(s):
        if raw[0] in '\'"':
            out.add(raw.strip('\'"'))
        elif raw in names:
            out.add(names[raw])
        else:
            # 래퍼를 거치는 것 — 부르는 자리에서 이름을 찾는다
            for call in re.findall(r'\w+\.(?:set|get|del)\(\s*(\w+)\s*[,)]', s):
                if call in names and WRAP_NAME.match(call):
                    out.add(names[call])
    return out


def keys():
    """화면마다 쓰는 저장 칸. 변수로 쓴 것은 그 파일 안에서 값을 찾아 푼다."""
    got = collections.defaultdict(set)
    for p in sorted(glob.glob(os.path.join(ROOT, '*.html'))):
        for k in keys_in(open(p, encoding='utf-8', errors='ignore').read()):
            got[k].add(os.path.basename(p))
    return got


def main():
    check = '--check' in sys.argv
    got = keys()
    print('이 브라우저에 남기는 칸 %d개\n' % len(got))
    for k in sorted(got):
        mark = '  ' if k in KNOWN else '⚠ '
        print('%s%-26s %-34s %s' % (mark, k, KNOWN.get(k, '**적어 두지 않은 칸**'),
                                    ' '.join(sorted(got[k]))[:40]))
    fresh = sorted(k for k in got if k not in KNOWN)
    gone = sorted(k for k in KNOWN if k not in got)
    bad = sorted(k for k in got if FORBIDDEN.search(k) and k not in FORBIDDEN_OK)
    okd = sorted(k for k in got if FORBIDDEN.search(k) and k in FORBIDDEN_OK)

    if fresh:
        print('\n적어 두지 않은 칸 %d개' % len(fresh))
        print('  늘어나는 것 자체는 괜찮다. 다만 **여기에 한 줄 적고** 지나가라 —')
        print('  "이건 앱 자료가 아니라 이 브라우저의 취향인가" 를 한 번 묻는 것이 이 자의 일이다.')
    if gone:
        print('\n적어 뒀는데 이제 안 쓰는 칸 %d개: %s' % (len(gone), ' '.join(gone)))
        print('  지워도 되지만, 옛 브라우저에 남아 있을 수 있으니 지우는 코드가 있는지 보고 빼라.')
    if okd:
        print('\n남의 기록이지만 **까닭을 적고 두기로 한 것** %d개' % len(okd))
        for k in okd:
            print('  %-26s %s' % (k, FORBIDDEN_OK[k]))
    if bad:
        print('\n⚠ 남의 기록으로 보이는 이름 %d개: %s' % (len(bad), ' '.join(bad)))
        print('  성적·명단은 시트에 있어야 한다. 브라우저를 비워도 아무것도 안 잃는 성질을 지킨다.')
        print('  여기 둬야 할 까닭이 있으면 FORBIDDEN_OK 에 **그 까닭과 함께** 적는다.')

    if check:
        # 없어진 칸은 빨간불이 아니다(줄이는 것은 좋은 일이다).
        print('\n' + ('FAIL' if (fresh or bad) else 'PASS'))
        return 1 if (fresh or bad) else 0
    return 0


if __name__ == '__main__':
    try:
        sys.exit(main())
    except BrokenPipeError:
        os._exit(0)
