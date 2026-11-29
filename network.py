"""Read the published Core parameter layout for the Visualizer's graph."""

import math
import struct
from ctypes import c_float
from dataclasses import dataclass


def products(weights, values):
    return [c_float(weight * value).value for weight, value in zip(weights, values)]


def accumulate(bias, terms):
    for term in terms:
        bias = c_float(bias + term).value
    if not math.isfinite(bias):
        raise RuntimeError("신경망 그래프의 중간값이 float32 범위를 벗어났습니다.")
    return bias


def strongest(terms, limit):
    return sorted(range(len(terms)), key=lambda index: -abs(terms[index]))[:limit]


def connection(layer, source, target, weight, term):
    return {"layer": layer, "source": source, "target": target, "weight": weight, "contribution": term}


@dataclass(frozen=True)
class Network:
    inputs: int
    hidden: int
    outputs: int
    weights: tuple[float, ...]

    @classmethod
    def load(cls, path, metadata, inputs, outputs):
        if (metadata.get("dtype") != "float32" or metadata.get("byte_order") != "little"
                or metadata.get("parameter_order") != "w1,b1,w2,b2"):
            raise ValueError(f"Unsupported parameter layout: {path.name}")
        hidden, count = metadata["hidden_units"], metadata["parameter_count"]
        if (type(hidden) is not int or not 1 <= hidden <= 4096 or outputs < 2
                or type(count) is not int or count != (inputs + 1) * hidden + (hidden + 1) * outputs
                or count > 1_000_000):
            raise ValueError(f"Invalid model dimensions: {path.name}")
        with (path / "weights.bin").open("rb") as stream:
            data = stream.read(count * 4 + 1)
        if len(data) != count * 4:
            raise ValueError(f"Weights file length does not match the model: {path.name}")
        weights = struct.unpack(f"<{count}f", data)
        if not all(map(math.isfinite, weights)):
            raise ValueError(f"Weights contain a nonfinite value: {path.name}")
        return cls(inputs, hidden, outputs, weights)

    def graph(self, observation, output):
        inputs = [c_float(value).value for value in observation]
        bias1 = self.inputs * self.hidden
        weights2 = bias1 + self.hidden
        bias2 = weights2 + self.hidden * self.outputs
        activations = []
        for index in range(self.hidden):
            start = index * self.inputs
            terms = products(self.weights[start:start + self.inputs], inputs)
            activations.append(max(0.0, accumulate(self.weights[bias1 + index], terms)))

        start = weights2 + output * self.hidden
        last_weights = self.weights[start:start + self.hidden]
        last_terms = products(last_weights, activations)
        bias = self.weights[bias2 + output]
        ranked = strongest(last_terms, 4)
        selected = set(ranked)
        input_nodes, edges = set(), []
        for unit in ranked:
            start = unit * self.inputs
            weights = self.weights[start:start + self.inputs]
            terms = products(weights, inputs)
            input_indices = strongest(terms, 3)
            input_nodes.update(input_indices)
            for index in input_indices:
                edges.append(connection("input", index, unit, weights[index], terms[index]))
            edges.append(connection("output", unit, output, last_weights[unit], last_terms[unit]))
        return {
            "output_index": output, "bias": bias, "trace_logit": accumulate(bias, last_terms),
            "remaining_contribution": math.fsum(term for index, term in enumerate(last_terms) if index not in selected),
            "inputs": [{"index": index, "value": inputs[index]} for index in sorted(input_nodes)],
            "hidden": [{"index": index, "value": activations[index], "bias": self.weights[bias1 + index]}
                       for index in sorted(ranked)],
            "edges": edges,
        }
