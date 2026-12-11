# Camera datasets for FocusFlow

| Source | Verified contents | Intended benchmark |
| --- | --- | --- |
| [iCatcher+ Lookit](https://osf.io/ujteb/) | Public child webcam MP4s and human gaze annotations. Video filenames include child and recording identifiers. The paper describes left, right and away gaze labels. | Gaze direction on unseen children. Verify annotation-to-video joins and group every video from a child in the same split. |
| [AutismBD](https://data.mendeley.com/datasets/srvz8fm2t4/1) | Webcam-derived CSVs for 72 children ages 4–14. Includes prompted directions, OpenVINO head angles, EAR and threshold-derived blink flags. The release contains no video. | A comparison of webcam-derived signals. Prompted gaze is a weak label. Blink flags and pose angles do not provide independent ground truth. |
| [PInSoRo](https://pmc.ncbi.nlm.nih.gov/articles/PMC6195299/) | Child interaction recordings. The video release requires a data protection form. | Evaluate suitability after authorized access and confirm the presence or feasibility of head and blink event annotation. |
| [QAMQOR](https://github.com/nazerkerakhymbayeva/QAMQOR) | Child-level splits, anonymized visual features, and engagement labels. Raw videos were withheld under participant consent. | Engagement benchmark from precomputed features. |

## Evaluation protocol

Keep a pseudonymous child ID and recording ID with every label. Split by child before calibration choices, feature fitting, hyperparameter tuning, and testing. Keep all recordings of a child together. Report the children's ages and capture conditions in aggregate where available. Tune in grouped training folds and lock a separate held-out child test set.

Use independently annotated gaze directions to report macro-F1 and a confusion matrix. For head pose, report mean absolute angular error when reference angles exist, or per-direction recall when only categorical labels exist. For blinks, independently annotate event start/end times, then report event precision and recall, count error per recording, and duration error. Report the fraction of video where the system abstained due to poor coverage. Compare against the current MediaPipe and EAR measurement rules.
