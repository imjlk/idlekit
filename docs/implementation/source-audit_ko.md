# 265c6ed 소스 감사

English version: [source-audit.md](./source-audit.md)

## 아직 런타임 fixture가 필요한 위험

- `bulk()` 견적이 `cost()`와 다른 action에서 size가 1보다 큰 경우.
- horizon `10`, `stepSec` `6`은 `PR-02` fixture다. `until`과 budget이 같은 틱에서 만나는 목표는 아직 별도 fixture가 필요하다.
- 양과 속도는 `number`에 들어가지 않고 비율은 유한한 경우.
- `classify`가 현재 다른 이름을 붙이는 느린 지수와 빠른 지수.
- `idk evaluate --strategy`와 같은 명령의 experience 단계 비교. `PR-07`이 `keepsResolvedRunConfiguration`으로 그 경우를 다룬다.

현재 숫자를 새 golden 파일의 정답으로 고정하지 않는다.

## Host 기준

root `tsconfig.json`은 없다. 패키지 설정은 `tsconfig.base.json`을 확장한다.

## 이 트랙 밖

- `breakEternity` 구현.
- Sobol 또는 Morris 전역 민감도, worker pool. `DX-05`는 나중에 선택할 때만.
- 일반 생산 네트워크 런타임. `PR-15`는 관측과 진단이다.
- 시뮬레이션 진행을 사업 매출이나 리텐션으로 해석하는 것.
- 지원 제품 런타임으로서의 Node 또는 브라우저.
- 이 계획 변경에서 npm에 배포하는 것.
