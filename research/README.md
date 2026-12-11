# Engagnition gaze benchmark

The [public archive](https://springernature.figshare.com/articles/dataset/Engagnition_A_multi-dimensional_dataset_for_engagement_recognition_of_children_with_autism_spectrum_disorder/24305908) contains human gaze and engagement annotations. The training script uses five-second windows with at least 80% paired data. Each fold trains on all other participants. Preprocessing is fitted inside each training fold. Prior-window features use only the immediately preceding valid window from the same recording.

```bash
python3 -m venv .venv
.venv/bin/python -m pip install -r research/requirements.txt
.venv/bin/python research/train_engagnition.py /path/to/engagnition.zip --artifacts /tmp/focusflow-research-models
```

The saved results cover 2,204 windows from 38 participants. Balanced logistic regression reached 0.4382 macro-F1 and 0.4621 balanced accuracy, compared with 0.2715 and 0.3406 for the gaze-ratio baseline. Overall accuracy was 57.71%, versus 56.40% for always predicting the dominant class. Recall for the middle class was 78 of 620 windows.

These are research models for human-annotated gaze. The public archive does not provide paired webcam imagery or matching head pose, EAR, or blink features. Before product use, evaluate with independently annotated webcam sessions and reserve a new participant-held-out test set. Treat the published results as a comparison of model candidates on this dataset.
