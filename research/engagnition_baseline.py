"""Compare gaze annotation and majority baselines on held-out Engagnition participants."""

import argparse
from bisect import bisect_right
from collections import Counter
import csv
from io import TextIOWrapper
import json
from math import ceil, isfinite
from pathlib import PurePosixPath
from zipfile import ZipFile

CLASSES = (0, 1, 2)
WINDOW_SECONDS = 5
SAMPLES_PER_SECOND = 10
MIN_COVERAGE = 0.8
MAX_SAMPLE_AGE_SECONDS = 0.1


def read_stream(archive, name, field, allowed):
    with archive.open(name) as handle:
        rows = csv.DictReader(TextIOWrapper(handle, encoding="utf-8-sig"))
        records = []
        for row in rows:
            try:
                time, value = float(row["SGTime"]), float(row[field])
            except (TypeError, ValueError):
                continue
            if isfinite(time) and time >= 0 and value in allowed:
                records.append((time, int(value)))
    records.sort()
    return tuple(zip(*records)) if records else ((), ())


def value_at(stream, time):
    times, values = stream
    index = bisect_right(times, time) - 1
    if index < 0 or time - times[index] > MAX_SAMPLE_AGE_SECONDS:
        return None
    return values[index]


def paired_windows(gaze, engagement):
    if not gaze[0] or not engagement[0]:
        return
    width = WINDOW_SECONDS * SAMPLES_PER_SECOND
    end = min(gaze[0][-1], engagement[0][-1])
    for start in range(0, ceil(end), WINDOW_SECONDS):
        samples = []
        for tick in range(width):
            time = start + tick / SAMPLES_PER_SECOND
            if time > end:
                break
            label = value_at(engagement, time)
            direction = value_at(gaze, time)
            if label is not None and direction is not None:
                samples.append((label, direction))
        if len(samples) < width * MIN_COVERAGE:
            continue
        counts = Counter(label for label, _ in samples)
        largest = max(counts.values())
        labels = [label for label, count in counts.items() if count == largest]
        if len(labels) == 1:
            yield start, [direction for _, direction in samples], labels[0]


def windows(gaze, engagement):
    for _, directions, label in paired_windows(gaze, engagement):
        yield sum(directions) / len(directions), label


def load_streams(path):
    with ZipFile(path) as archive:
        names = set(archive.namelist())
        for name in sorted(names):
            gaze_file = PurePosixPath(name)
            if gaze_file.name != "GazeData.csv" or len(gaze_file.parts) < 3:
                continue
            labels = str(gaze_file.with_name("EngagementData.csv"))
            if labels not in names:
                continue
            participant = gaze_file.parent.name.upper()
            gaze = read_stream(archive, name, "Gaze", (0, 1))
            engagement = read_stream(archive, labels, "Engagement", CLASSES)
            yield participant, gaze, engagement


def load_examples(path):
    for participant, gaze, engagement in load_streams(path):
        for ratio, label in windows(gaze, engagement):
            yield participant, ratio, label


def gaze_bin(ratio):
    return min(4, int(ratio * 5))


def metrics(pairs):
    counts = Counter(pairs)
    by_class = []
    for label in CLASSES:
        support = sum(counts[label, predicted] for predicted in CLASSES)
        predicted = sum(counts[actual, label] for actual in CLASSES)
        true_positive = counts[label, label]
        by_class.append({
            "label": label,
            "support": support,
            "recall": true_positive / support if support else 0,
            "f1": 2 * true_positive / (support + predicted) if support + predicted else 0,
        })
    return {
        "balanced_accuracy": round(sum(row["recall"] for row in by_class) / len(CLASSES), 4),
        "macro_f1": round(sum(row["f1"] for row in by_class) / len(CLASSES), 4),
        "confusion_matrix": [[counts[a, p] for p in CLASSES] for a in CLASSES],
    }


def benchmark(examples):
    participants = sorted({participant for participant, _, _ in examples})
    if len(participants) < 2:
        raise ValueError("At least two distinct participants are required.")
    majority_results, gaze_results = [], []
    for held_out in participants:
        priors, bins = Counter(), Counter()
        test = []
        for participant, ratio, label in examples:
            if participant == held_out:
                test.append((ratio, label))
            else:
                priors[label] += 1
                bins[gaze_bin(ratio), label] += 1
        majority = max(CLASSES, key=lambda label: priors[label])
        for ratio, actual in test:
            group = gaze_bin(ratio)
            # Learn each gaze bin using training participants only. Ties use the
            # training class distribution, including when the bin was unseen.
            prediction = max(CLASSES, key=lambda label: (bins[group, label], priors[label]))
            majority_results.append((actual, majority))
            gaze_results.append((actual, prediction))
    return {
        "split": "leave_one_participant_out",
        "feature": "human_annotated_gaze_ratio",
        "participants_with_usable_windows": len(participants),
        "windows": len(examples),
        "window_seconds": WINDOW_SECONDS,
        "class_support": dict(sorted(Counter(label for _, _, label in examples).items())),
        "majority_baseline": metrics(majority_results),
        "gaze_annotation_baseline": metrics(gaze_results),
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", help="Path to the public Engagnition Dataset.zip")
    args = parser.parse_args()
    print(json.dumps(benchmark(list(load_examples(args.archive))), indent=2))
