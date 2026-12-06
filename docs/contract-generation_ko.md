# 계약 생성

영문 원문: [contract-generation.md](./contract-generation.md)

## 등록 범위

`packages/core/src/scenario/scenarioContract.ts`의 `contractRegistry`는 `idlekit.scenario.v1`과 `idlekit.analysis.artifact.v1`을 담는다. `PR-09`는 `typia.json.schema<EtaEstimateV1, "3.1">()`의 `idlekit.eta.estimate.v1`을 더한다. `PR-10`은 `typia.json.schema<ResetCycleArtifactV1, "3.1">()`의 `idlekit.reset-cycle.v1`을 더한다. `PR-12`는 `typia.json.schema<GrowthFitArtifactV1, "3.1">()`의 `idlekit.growth-fit.v1`을 더한다. `PR-11`은 `typia.json.schema<ResetPolicyArtifactV1, "3.1">()`의 `idlekit.reset-policy.v1`을 더한다. `PR-13`은 `typia.json.schema<DistributionArtifactV1, "3.1">()`의 `idlekit.distribution.v1`을 더한다. `PR-14`는 `typia.json.schema<ExperimentArtifactV1, "3.1">()`의 `idlekit.experiment.v1`을 더한다. `PR-17`은 `typia.json.schema<BalanceCheckDocumentV1, "3.1">()`의 `idlekit.balance-checks.v1`을 더한다. `PR-18`은 `typia.json.schema<JudgeReportV1, "3.1">()`의 `idlekit.judge.v1`을 더한다. `PR-15`는 `typia.json.schema<FlowReportV1, "3.1">()`의 `idlekit.flow.v1`을 더한다. `PR-16`은 `typia.json.schema<AdvanceReportV1, "3.1">()`의 `idlekit.advance.v1`을 더한다. `PR-19`는 `typia.json.schema<JevAdvisoryV1, "3.1">()`의 `idlekit.jev.advisory.v1`을 더한다. 분석 항목은 `typia.json.schema<AnalysisArtifactV1, "3.1">()`이다. 기존 출력 schema를 이 목록으로 옮기지 않는다. `docs/schemas/*.output.schema.json`의 CLI 출력 schema는 손으로 쓴 계약이다. `eta.output.schema.json`도 손으로 쓴 계약으로 남는다. replay `artifact.v1.schema.json`은 이 계약이 아니다.

`scenario.v1.fields.json`은 생성된 schema에 이미 있는 이름, const 값, description이다. 설계 의도, 예시 숫자, 한국어 문장은 authored 문서에 둔다.

## 런타임 차이

schema 본문은 `additionalProperties`가 false다. `typia.createValidate<ScenarioV1>()`는 알 수 없는 키를 허용한다. `validateScenarioV1`도 허용한다. schema 문장을 기존 시나리오 파일의 새 거부로 보지 않는다.

Node.js and browser runtimes are not part of the v1 compatibility contract.
