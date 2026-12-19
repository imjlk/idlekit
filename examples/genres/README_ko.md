# 장르 프리셋

English version: [README.md](./README.md)

이 디렉터리의 파일은 각각 `idk init scenario --preset <genre>`의 출력이며, `bun run templates:check`가 CLI 소스와 같은지 확인한다. 모든 프리셋은 내장 모델에서 돌아가므로 plugin이 필요 없다. `labyrinth-defense-v1.json`은 CLI 프리셋이 아닌 추가 레퍼런스 시나리오다.

| 프리셋 | 파일 | 모델 | 보여 주는 것 |
| --- | --- | --- | --- |
| `cookie-clicker` | [`cookie-clicker-v1.json`](./cookie-clicker-v1.json) | `exponential` | 시드 고정 골든 쿠키 드롭, 프렌지 이벤트, 행운 클릭을 가진 빠르게 커지는 생산기 하나 |
| `tycoon` | [`tycoon-v1.json`](./tycoon-v1.json) | `multi-currency` | 여러 사업체, 상한 있는 프리미엄 재화, 넘침을 변환하는 시장 |
| `prestige-heavy` | [`prestige-heavy-v1.json`](./prestige-heavy-v1.json) | `prestige` | 짧은 런. `scripted` 전략이 `prestige.reset`이 열리자마자 리셋한다 |
| `crafting` | [`crafting-v1.json`](./crafting-v1.json) | `production-chain` | 나무와 돌을 모아 판자와 도구를 만들고 도구를 판다. 해금 조건과 저장 상한 |
| `session-arcade` | [`session-arcade-v1.json`](./session-arcade-v1.json) | `exponential` | 잦은 치명타, 보너스 라운드, log 소프트캡을 가진 30분 루프 |
| `labyrinth-defense`(레퍼런스) | [`labyrinth-defense-v1.json`](./labyrinth-defense-v1.json) | `prestige` | 지하 웨이브 디펜스 미궁. 스켈레톤 레벨, 기반암 봉인 소프트캡과 시드 고정 성전 웨이브가 있는 SOUL 수입, CORE를 주는 시간 되돌리기 리셋, 고 ARPPU 수익화 블록 |

## 프리셋

프리셋마다 설계 의도, 먼저 손볼 파라미터, 핵심 질문에 답하는 분석 명령을 적는다.

### `cookie-clicker`

- 의도: `frequent-progression`. 클릭과 자동 생산기 하나가 빠르게 커지고, 시드 고정 운 요소가 짧은 세션을 살린다.
- 주요 파라미터: `growthRate` 1.06과 `costGrowth` 1.15가 구매 주기를 정한다. `softCap`(`pow`, `1e5`부터, 강도 0.6)이 후반 성장을 꺾는다. `stochastic.crit`(2%, x7), `golden-cookie` 드롭(초당 0.005, 수입 300초분), `frenzy` 이벤트(15분마다 35%, 77초 동안 x7).
- 권장 명령:

```bash
idk experience cookie-clicker-v1.json --format md
idk eta cookie-clicker-v1.json --target-worth 1e6 --format json
idk growth cookie-clicker-v1.json --format json
```

### `tycoon`

- 의도: `scale-fantasy`. 건물이 쌓이고, 프리미엄 재화가 최상위 건물을 막으며, 넘친 재화는 되판다.
- 주요 파라미터: `generators` 사다리(`lemonade` → `newspaper` → `car-wash`, 단계별 `costBase`/`incomePerLevel`). `cap` 100, `valueInPrimary` 25인 `gold`. `investor`(gold 수입, `maxLevel` 20). gold로 사는 `bank`(`maxLevel` 10이라 마지막 레벨 가격 약 85 gold도 cap 안에 든다). `autoConvert: overflow`로 도는 `sell-gold` 교환(비율 20, 수수료 0.15).
- 권장 명령:

```bash
idk simulate tycoon-v1.json --format md
idk growth tycoon-v1.json --format json
idk evaluate tycoon-v1.json --format md
```

### `prestige-heavy`

- 의도: `strategic-optimization`. 리셋 루프가 곧 게임이다. 런은 짧고 리셋마다 영구 배율이 붙는다.
- 주요 파라미터: `prestige.requirement` `5e3`. 지수 0.5인 `root` `formula`. `multiplierPerPoint` 0.1(`additive`). `minRunSec` 300과 `minGain` 2가 리셋을 막는다. `starterCash`와 `keepLevels` 3이 재시작을 부드럽게 한다. `scripted` 전략은 매 루프에서 `prestige.reset`을 먼저 시도한다.
- 권장 명령:

```bash
idk simulate prestige-heavy-v1.json --format md
idk reset-policy prestige-heavy-v1.json --scan 300..1800 --step 300 --format md
idk prestige-cycle prestige-heavy-v1.json --format md
```

### `crafting`

- 의도: `strategic-optimization`. 자원이 레시피를 따라 흐르므로 체인이 해금될수록 병목이 옮겨 간다.
- 주요 파라미터: `valueInPrimary`(순자산 가중치)를 가진 `resources`와 `plank`의 `cap` 150. `lumberjack` → `quarry` → `sawmill` → `workshop` → `trader` 레시피마다 `inputs`, `outputs`, `timeSec`, `build` 비용, `unlock` 조건. `trader`의 `maxLevel` 20.
- 권장 명령:

```bash
idk simulate crafting-v1.json --format md
idk eta crafting-v1.json --target-worth 1e5 --format json
idk experience crafting-v1.json --format md
```

### `session-arcade`

- 의도: 30분 clock 안의 `frequent-progression`. 긴 꼬리보다 세션당 작은 성취가 많은 것이 중요하다.
- 주요 파라미터: `clock.durationSec` 1800. 싼 `costBase` 5와 `costGrowth` 1.1, `maxLevel` 120. 1000부터 `log` `softCap`. `stochastic.crit`(10%, x3). `bonus-round` 이벤트(3분마다 50%, 20초 동안 x4). `design.sessionPattern` `short-bursts`.
- 권장 명령:

```bash
idk experience session-arcade-v1.json --format md
idk evaluate session-arcade-v1.json --horizons 30m,2h --format md
```

### `labyrinth-defense`(레퍼런스 시나리오)

- 상태: `idk init scenario --preset` 장르가 아닌 레퍼런스 시나리오다. CLI 템플릿에서 생성되지 않으며 `templates:check`도 비교하지 않는다. 수치는 검증된 Lich Rich 미궁 경제를 그대로 쓴다.
- 의도: 3일 동안의 `short-bursts` 세션 안의 `strategic-optimization`. 웨이브가 미궁으로 밀려오고, 스켈레톤 레벨이 SOUL 수입을 올리며, 시간 되돌리기(`prestige.reset` 액션)가 런을 영구 CORE 포인트로 바꾼다.
- 주요 파라미터: `costBase` 18 SOUL, `costGrowth` 1.132, `maxLevel` 300. `idleIncome` 3, `baseIncome` 4, `growthRate` 1.072. 기반암 봉인 `softCap`(`pow`, `6e4`부터, 강도 0.64). `stochastic.crit`(8%, x6), `crusader_chest` 드롭(초당 0.008, 수입 90초분), `hero_crusade_wave` 이벤트(10분마다 40%, 60초 동안 x5). 시간 되돌리기는 런 순자산 `requirement` `3e4`, 지수 0.55인 `root` 공식, `multiplierPerPoint` 0.16(`additive`), `minRunSec` 600, `minGain` 2, `starterCash` 120, `keepLevels` 5를 쓴다. `monetization` 블록은 고 ARPPU 코호트(`arppuDaily` 92000 KRW, 결제 전환 4.8%, D90 잔존 8%)를 모델링한다.
- 시드 `20261219` 검증 결과: `simulate`는 2시간 런을 시간 되돌리기 11회, CORE 85(x14.6)로 끝낸다. `prestige-cycle`은 1200초 간격을 고른다. D90 순 LTV는 유저당 약 52,723 KRW다.
- 권장 명령:

```bash
idk simulate labyrinth-defense-v1.json --seed 20261219 --format md
idk prestige-cycle labyrinth-defense-v1.json --seed 20261219 --format md
idk ltv labyrinth-defense-v1.json --seed 20261219 --format md
idk export engine labyrinth-defense-v1.json --target generic --out ../engine-integration/phaser/labyrinth.engine-params.json
```

이 export는 [examples/engine-integration/phaser](../engine-integration/phaser/README_ko.md)의 Phaser 4 / TypeScript 어댑터가 읽는다.

## 튜토리얼

```bash
idk init scenario --preset cookie-clicker --out ./my-clicker.json
idk validate ./my-clicker.json
idk simulate ./my-clicker.json --format md
idk experience ./my-clicker.json --format md
idk evaluate ./my-clicker.json --format md
```

클론에서는 `idk` 대신 `bun run --cwd packages/cli dev --`를 쓴다.

- `experience`는 프리셋의 `design.sessionPattern`을 읽는다. 확률 프리셋은 `analysis.experience.draws`를 설정하므로 `experience`가 Monte Carlo 신뢰구간을 출력한다.
- `simulate` 중에 리셋하는 프리셋은 `prestige-heavy`뿐이다. 고정 리셋 간격 비교는 `idk reset-policy`로 한다.
- `--preset <genre>`는 시나리오 하나를 쓴다. `--wizard`, `--name`, `intro` 외의 track은 받지 않는다.
- 프리셋을 튜닝하려면 설계 연구 spec을 쓰고 `idk sensitivity`와 `idk optimize`를 실행한다. [고급 분석](../../docs/advanced-analysis_ko.md)을 본다.
