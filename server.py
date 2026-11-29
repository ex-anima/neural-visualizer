"""Compare two saved Ex Anima models through the existing Core inference CLI."""

import argparse
import json
import math
import subprocess
from dataclasses import dataclass
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from network import Network


ROOT = Path(__file__).resolve().parent
WORKSPACE = ROOT.parent
MODELS = WORKSPACE / "models/v0.1.0-candidate"
STATIC = {
    "/": ("index.html", "text/html; charset=utf-8"),
    "/app.css": ("app.css", "text/css; charset=utf-8"),
    "/app.js": ("app.js", "text/javascript; charset=utf-8"),
    "/graph.js": ("graph.js", "text/javascript; charset=utf-8"),
    "/loss.js": ("loss.js", "text/javascript; charset=utf-8"),
}
MAX_BODY = 256 * 1024
MAX_LOSS_FILE = 1024 * 1024
FLOAT32_MAX = 3.4028234663852886e38


@dataclass(frozen=True)
class Model:
    path: Path
    features: tuple[str, ...]
    labels: tuple[str, ...]
    hidden: int
    parameters: int
    network: Network
    signatures: tuple

    @property
    def name(self):
        return {"cautious": "안정형", "aggressive": "공격형"}.get(self.path.name, self.path.name)

    def details(self):
        return {"name": self.name, "directory": self.path.name, "features": self.features,
                "hidden": self.hidden, "outputs": len(self.labels), "parameters": self.parameters}

    def check_files(self):
        if self.signatures != model_signatures(self.path):
            raise RuntimeError(f"{self.name} 모델 파일이 바뀌었습니다. Visualizer를 다시 실행하세요.")


def model_signatures(path):
    return tuple((stat.st_size, stat.st_mtime_ns) for stat in
                 ((path / filename).stat() for filename in ("model.json", "weights.bin")))


def read_model(path):
    signatures = model_signatures(path)
    metadata_path = path / "model.json"
    with metadata_path.open("rb") as stream:
        payload = stream.read(4 * 1024 * 1024 + 1)
    if len(payload) > 4 * 1024 * 1024:
        raise ValueError(f"Model metadata is too large: {path.name}")
    data = json.loads(payload)
    if not isinstance(data, dict) or data.get("format") != "exanima-mlp-v1":
        raise ValueError(f"Unsupported model format: {path.name}")
    features, labels = data["input_features"], data["labels"]
    for names in (features, labels):
        if (not isinstance(names, list) or not 1 <= len(names) <= 4096
                or any(not isinstance(name, str) or not name or len(name.encode("utf-8")) > 256 for name in names)
                or len(set(names)) != len(names)):
            raise ValueError(f"Invalid feature or label names: {path.name}")
    network = Network.load(path, data, len(features), len(labels))
    model = Model(path, tuple(features), tuple(labels), data["hidden_units"], data["parameter_count"], network, signatures)
    model.check_files()
    return model


def read_observation(values, features):
    if not isinstance(values, list) or len(values) != len(features):
        raise ValueError(f"입력값 {len(features)}개를 특성 순서대로 입력하세요.")
    for name, value in zip(features, values):
        if type(value) not in (int, float) or not -FLOAT32_MAX <= value <= FLOAT32_MAX:
            raise ValueError(f"{name}에 float32 범위의 유한한 숫자를 입력하세요.")
    return values


def infer(executable, model, values):
    model.check_files()
    try:
        process = subprocess.run([str(executable), str(model.path)], input=json.dumps(values) + "\n",
                                 capture_output=True, text=True, encoding="utf-8", timeout=8)
    except subprocess.TimeoutExpired as error:
        raise RuntimeError(f"{model.name} 모델의 추론 응답 시간이 초과됐습니다.") from error
    if process.returncode != 0:
        raise RuntimeError(f"{model.name} 모델을 읽거나 추론하는 데 실패했습니다. 모델 파일과 입력값을 확인하세요.")
    prediction = json.loads(process.stdout)
    selected, scores = prediction["index"], prediction["logits"]
    if (type(selected) is not int or not 0 <= selected < len(model.labels)
            or prediction["label"] != model.labels[selected] or len(scores) != len(model.labels)
            or any(type(score) not in (int, float) or not math.isfinite(score) for score in scores)):
        raise RuntimeError(f"{model.name} 모델의 Core CLI 응답 형식이 모델 정보와 일치하지 않습니다.")
    model.check_files()
    return {"decision": prediction["label"], "selected_index": selected,
            "scores": [{"label": label, "score": value} for label, value in zip(model.labels, scores)],
            "graph": model.network.graph(values, selected)}


def starting_observation(features):
    example = json.loads((ROOT / "demo_observation.json").read_bytes())
    if set(example["features"]) == set(features):
        return [example["features"][feature] for feature in features], example["source"]
    return [0.0] * len(features), None


def observations_for(models, observation):
    values = dict(zip(models[0].features, observation))
    return [[values[feature] for feature in model.features] for model in models]


def compare(executable, models, observation):
    return [infer(executable, model, values) for model, values in zip(models, observations_for(models, observation))]


def read_training_loss(model, path):
    explicit = path is not None
    path = path if explicit else model.path / "loss-history.json"
    try:
        with path.open("rb") as stream:
            payload = stream.read(MAX_LOSS_FILE + 1)
        if len(payload) > MAX_LOSS_FILE:
            raise ValueError("Loss record exceeds the size limit")
        document = json.loads(payload)
        epochs = document["epochs"]
        if type(epochs) is not int or not 1 <= epochs <= 10000:
            raise ValueError("Invalid epoch count")
        if "format" in document:
            if document["format"] != "exanima-loss-history-v1" or document["metric"] != "mean_cross_entropy":
                raise ValueError("Unsupported loss history format")
            kind, values = "history", document["loss"]
            if not isinstance(values, list) or len(values) != epochs + 1:
                raise ValueError("Missing loss values")
        else:
            kind = "summary"
            values = [document["initial_loss"], document["final_loss"]]
        if any(type(value) not in (int, float) or not 0 <= value <= 2 * FLOAT32_MAX for value in values):
            raise ValueError("Invalid loss values")
        return {"kind": kind, "epochs": epochs, "values": values}
    except FileNotFoundError:
        return {"error": "지정한 학습 기록 파일을 찾을 수 없습니다."} if explicit else None
    except (OSError, ValueError, KeyError, TypeError):
        return {"error": "학습 기록을 읽을 수 없습니다. JSON 형식과 에폭별 값의 개수를 확인하세요."}


def make_handler(executable, models, initial):
    class Handler(BaseHTTPRequestHandler):
        def respond(self, status, mime, payload):
            self.send_response(status)
            self.send_header("Content-Type", mime)
            self.send_header("Content-Length", str(len(payload)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'")
            self.end_headers()
            self.wfile.write(payload)

        def json_response(self, status, body):
            self.respond(status, "application/json; charset=utf-8", json.dumps(body, ensure_ascii=False).encode("utf-8"))

        def local_request(self):
            host = self.headers.get("Host")
            port = self.server.server_port
            origin = self.headers.get("Origin")
            return host in {f"127.0.0.1:{port}", f"localhost:{port}"} and origin in (None, f"http://{host}")

        def do_GET(self):
            if not self.local_request():
                self.json_response(403, {"error": "로컬 주소에서 접속하세요."})
            elif self.path == "/api/session":
                self.json_response(200, initial)
            elif self.path in STATIC:
                filename, mime = STATIC[self.path]
                self.respond(200, mime, (ROOT / "static" / filename).read_bytes())
            else:
                self.json_response(404, {"error": "요청한 경로를 찾을 수 없습니다."})

        def do_POST(self):
            if not self.local_request():
                self.json_response(403, {"error": "로컬 주소에서 접속하세요."})
                return
            if self.path not in {"/api/compare", "/api/graph"}:
                self.json_response(404, {"error": "요청한 경로를 찾을 수 없습니다."})
                return
            if self.headers.get_content_type() != "application/json":
                self.json_response(415, {"error": "JSON 요청을 사용하세요."})
                return
            try:
                length = int(self.headers.get("Content-Length", "0"))
                if not 0 < length <= MAX_BODY:
                    raise ValueError("요청 크기가 허용 범위를 벗어났습니다.")
                body = json.loads(self.rfile.read(length))
                expected = {"observation"} if self.path == "/api/compare" else {"observation", "model", "output"}
                if not isinstance(body, dict) or set(body) != expected:
                    raise ValueError("observation 배열을 제공하세요.")
                observation = read_observation(body["observation"], models[0].features)
                if self.path == "/api/graph":
                    side, output = body["model"], body["output"]
                    if (type(side) is not int or not 0 <= side < len(models)
                            or type(output) is not int or not 0 <= output < len(models[side].labels)):
                        raise ValueError("표시할 모델과 행동 라벨을 선택하세요.")
            except (ValueError, UnicodeError) as error:
                self.json_response(400, {"error": str(error)})
                return
            try:
                if self.path == "/api/graph":
                    model = models[side]
                    model.check_files()
                    values = observations_for(models, observation)[side]
                    self.json_response(200, {"graph": model.network.graph(values, output)})
                else:
                    self.json_response(200, {"results": compare(executable, models, observation)})
            except (OSError, RuntimeError, ValueError, KeyError, TypeError) as error:
                message = str(error) if isinstance(error, RuntimeError) else "Core CLI의 응답을 읽을 수 없습니다."
                self.json_response(422, {"error": message})

    return Handler


def serve(args):
    models = [read_model(path.resolve()) for path in (args.left, args.right)]
    features = models[0].features
    if set(features) != set(models[1].features):
        raise ValueError("두 모델이 같은 입력 특성을 사용해야 공통 관측으로 비교할 수 있습니다.")
    observation, source = starting_observation(features)
    executable = args.infer.resolve(strict=True)
    details = [{**model.details(), "training_loss": read_training_loss(model, path)}
               for model, path in zip(models, (args.left_loss, args.right_loss))]
    initial = {"models": details, "observation": observation, "source": source,
               "results": compare(executable, models, observation)}
    with ThreadingHTTPServer(("127.0.0.1", args.port), make_handler(executable, models, initial)) as server:
        print(f"Neural Visualizer  http://127.0.0.1:{server.server_port}/", flush=True)
        server.serve_forever()


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--infer", type=Path, default=WORKSPACE / "core/build/inference/Release/exanima-infer.exe")
    cli.add_argument("--left", type=Path, default=MODELS / "cautious")
    cli.add_argument("--right", type=Path, default=MODELS / "aggressive")
    cli.add_argument("--left-loss", type=Path, help="Loss history or training summary for the left model")
    cli.add_argument("--right-loss", type=Path, help="Loss history or training summary for the right model")
    cli.add_argument("--port", type=int, default=8765, help="Use 0 to select a free local port")
    args = cli.parse_args()
    try:
        serve(args)
    except KeyboardInterrupt:
        pass
    except (OSError, ValueError, RuntimeError, KeyError, TypeError) as error:
        cli.exit(1, f"Visualizer: {error}\n")
