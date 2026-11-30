# Ex Anima Neural Visualizer

저장된 모델 두 개에 같은 관측을 입력해 구조, 입력 특성, 선택 행동과 라벨별 점수를 비교하는 로컬 도구다. `exanima-infer`의 출력 점수를 그대로 받으며 화면에서는 소수점 네 자리까지 표시한다. 숫자 위에 마우스를 올리면 원래 값을 확인할 수 있다.

## Windows x64 배포본 실행

[v0.1.2 ZIP](https://github.com/ex-anima/docs/releases/download/v0.1.2/ExAnima-v0.1.2-windows-x64.zip)을 풀고 `start-visualizer.cmd`를 실행한다. Python 3.10 이상과 Microsoft Visual C++ x64 런타임이 필요하다. 브라우저에서 안정형·공격형 그래프와 동봉한 학습 손실을 볼 수 있다. [릴리스와 체크섬](https://github.com/ex-anima/docs/releases/tag/v0.1.2) · [검증 결과](https://github.com/ex-anima/docs/blob/main/DEVELOPMENT_STATUS.md#구현-및-검증)

## 소스에서 실행

Python 3.10 이상과 Core 추론 실행 파일이 필요하다. Ex Anima 작업공간에서 다음 명령을 사용한다.

```powershell
python -B neural-visualizer/server.py
```

브라우저에서 `http://127.0.0.1:8765/`를 연다. 관측값을 바꾸고 **추론 실행**을 누르면 같은 입력을 두 모델에 적용한다. **초기값 복원**은 v0.1.0 Sandbox 재생에서 가져온 관측과 두 결과를 복원한다. 각 모델의 **전체 점수 보기**에서 모든 라벨을 확인할 수 있다.

## 신경망 그래프 읽기

두 그래프에 실제 모델의 입력층, 은닉층, 출력층과 각 층의 전체 노드 수를 표시한다. 처음에는 Core가 선택한 행동을 살펴본다. 그래프의 출력 노드나 **살펴볼 출력** 목록에서 다른 라벨을 선택할 수 있다.

- 출력에 더해지는 절댓값이 큰 은닉 노드 최대 4개와, 그 노드마다 ReLU 이전 값에 크게 기여한 입력 최대 3개의 연결을 표시한다.
- 파란 실선은 양의 가중치, 주황 점선은 음의 가중치다. 선이 굵을수록 가중치의 절댓값이 크다. 노드의 명암은 해당 층에서 표시 중인 값의 절댓값을 기준으로 한다.
- 선을 누르거나 **연결 상세**에서 선택하면 `입력값 × 가중치` 또는 `ReLU 활성값 × 가중치`를 확인할 수 있다. 입력 노드와 은닉 노드를 누르면 현재 입력값과 ReLU 활성값을 각각 볼 수 있다.
- 그래프는 저장된 가중치를 읽어 중간값과 연결의 기여를 계산한다. 행동 표와 출력 로짓의 기준은 기존 Core CLI 응답이다. 결과를 읽을 때는 출력 편향과 그래프에 표시되지 않은 은닉 항도 함께 확인할 수 있다.

## 공개 릴리스의 모델 사용

릴리스 ZIP에서 꺼낸 모델과 실행 파일을 소스 실행에 연결하려면 아래처럼 압축 해제한 폴더의 경로를 지정한다.

```powershell
python -B neural-visualizer/server.py --infer .\release\bin\exanima-infer.exe --left .\release\models\cautious --right .\release\models\aggressive
```

입력 특성 이름이 같은 모델을 비교한다. 모델 안의 특성 순서가 다르면 이름을 기준으로 Core에 전달할 배열을 재정렬한다. 예제와 다른 입력 특성 세트는 0으로 시작한다. `--port 0`을 지정하면 빈 로컬 포트를 골라 주소를 터미널에 표시한다.

## 학습 손실 그래프

Core 학습 명령의 끝에 `--loss-history`를 넣으면 모델 디렉터리에 `loss-history.json`이 생긴다. Visualizer는 해당 모델 폴더에서 파일을 읽고, 학습 시작과 각 에폭이 끝난 뒤의 평균 교차 엔트로피를 그린다. 슬라이더를 움직여 에폭별 값을 확인할 수 있다.

기존 학습에서 Core의 표준 출력 요약만 보관했다면 해당 JSON을 `--left-loss` 또는 `--right-loss`에 각각 지정한다. 이 옵션은 다른 위치에 저장한 에폭별 손실 파일에도 사용할 수 있다. 요약에는 시작값과 종료값 두 점을 표시한다.

```powershell
python -B neural-visualizer/server.py --left .\models\cautious --right .\models\aggressive --left-loss .\logs\cautious-summary.json
```

이 예에서 안정형은 지정한 요약을, 공격형은 모델 폴더의 손실 기록을 읽는다. [Core 손실 기록 형식](https://github.com/ex-anima/docs/blob/main/CORE_OFFLINE_BC.md#에폭별-학습-손실)

## Core와 연결

로컬 서버는 두 모델 디렉터리의 `model.json`에서 구조를 읽고, 관측을 기존 Core CLI의 JSON Lines 표준 입력으로 전달한다. 모델 파일에는 읽기 전용으로 접근한다. [Core 공개 규격](https://github.com/ex-anima/docs/blob/main/CORE_OFFLINE_BC.md)

기능별 검증 기록은 Visualizer 작업 카드에서 확인할 수 있다. [Visualizer 작업 카드](https://app.notion.com/p/4252b85101c8817dab7df9b486a3145f)
