"""Train research models on human gaze annotations with participant-held-out evaluation."""

import argparse
from collections import Counter
import json
from pathlib import Path

import joblib
import numpy as np
from sklearn.base import clone
from sklearn.ensemble import RandomForestClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.model_selection import LeaveOneGroupOut
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

from engagnition_baseline import benchmark, load_streams, metrics, paired_windows

FEATURES = ("gaze_fraction", "transition_fraction", "first_half_fraction",
            "second_half_fraction", "longest_on_fraction", "longest_off_fraction",
            "previous_gaze_fraction", "has_previous_window")


def mean(values):
    return sum(values) / len(values)


def longest_run(values, target):
    best = count = 0
    for value in values:
        count = count + 1 if value == target else 0
        best = max(best, count)
    return best


def examples(archive):
    for participant, gaze, engagement in load_streams(archive):
        previous_start, previous_fraction = -10, 0.0
        for start, values, label in paired_windows(gaze, engagement):
            half = len(values) // 2
            fraction = mean(values)
            adjacent = start - previous_start == 5
            yield participant, [
                fraction,
                mean([a != b for a, b in zip(values, values[1:])]),
                mean(values[:half]), mean(values[half:]),
                longest_run(values, 1) / len(values), longest_run(values, 0) / len(values),
                previous_fraction if adjacent else 0.0, int(adjacent),
            ], label
            previous_start, previous_fraction = start, fraction


def train(archive, artifact_dir):
    rows = list(examples(archive))
    if not rows:
        raise ValueError("No valid gaze and engagement pairs found.")
    groups, features, labels = map(np.asarray, zip(*rows))
    models = {
        "balanced_logistic": make_pipeline(
            StandardScaler(), LogisticRegression(class_weight="balanced", max_iter=500, random_state=42)
        ),
        "balanced_random_forest": RandomForestClassifier(
            n_estimators=160, max_depth=5, min_samples_leaf=12,
            class_weight="balanced_subsample", random_state=42, n_jobs=2,
        ),
    }
    baseline = benchmark([(group, float(feature[0]), int(label)) for group, feature, label in rows])
    splits = list(LeaveOneGroupOut().split(features, labels, groups))
    result = {
        "method": "leave_one_participant_out",
        "input": "human_annotated_gaze_only",
        "participants": len(splits),
        "windows": len(rows),
        "class_support": dict(sorted(Counter(map(int, labels)).items())),
        "features": list(FEATURES),
        "majority": baseline["majority_baseline"],
        "gaze_ratio_bins": baseline["gaze_annotation_baseline"],
        "models": {},
    }
    for name, estimator in models.items():
        predictions = np.empty_like(labels)
        for fit, test in splits:
            model = clone(estimator).fit(features[fit], labels[fit])
            predictions[test] = model.predict(features[test])
        result["models"][name] = {
            **metrics(list(zip(map(int, labels), map(int, predictions)))),
            "accuracy": round(float(np.mean(labels == predictions)), 4),
        }
        if artifact_dir:
            artifact_dir.mkdir(parents=True, exist_ok=True)
            joblib.dump({
                "input": result["input"], "features": FEATURES,
                "model": estimator.fit(features, labels),
            }, artifact_dir / f"{name}.joblib")
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    parser.add_argument("--artifacts", type=Path, help="Optional destination for fitted research models")
    args = parser.parse_args()
    print(json.dumps(train(args.archive, args.artifacts), indent=2))
