# FocusFlow Learning Hub

A responsive web app with separate child, parent, and educator workspaces. Children play Shape Match, Pattern Path, and Signal Station. Each learner can have one open assignment per activity. An early attempt keeps that assignment open. Adults can assign it again after completion. Signal Station is an original picture-clue journey. Choosing the correct picture advances the train. Parents create learner profiles and control sharing. Connected educators can assign activities and view session reports. Reports include daily counts, completed activities, time spent, CSV export, and a print layout for PDF.

## Run locally

Requires Node 26. Run `npm ci`, copy `.env.example` to `.env.local`, and fill in the Supabase project URL and publishable key. Apply the SQL migrations in `supabase/` in numeric order to the target Supabase project before enabling live sign-in. Run `npm run dev` and open http://127.0.0.1:4185. Use **Explore demo** for fictional data when Supabase is unavailable.

## Verify

Run `npm test` and `npm run build`. In the live app, create a parent and educator account. From the parent workspace add a learner, copy both access codes, and assign an activity. Open the child workspace in a separate browser session and save an activity. Use the sharing code in the educator workspace and verify that both adults can see the saved play in Reports. Revoke educator access from the parent workspace and verify that the educator can no longer read the report.

## Deploy a preview

Use the Vite preset in Vercel. Add `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` to the Preview environment. Add the preview origin in Supabase Authentication → URL Configuration → Redirect URLs for email confirmation. The Learning Hub migration uses separate database objects and shares the Supabase project's Auth service.

## Camera observations

A parent can allow camera measurement for a learner in **Overview → Learner access**. During an activity a child can turn it on, grant camera permission and look toward the center of the screen to calibrate. Activities also work with the camera off. The camera stops when paused, completed, closed or hidden. Consent is rechecked on start and during capture. If consent is withdrawn, subsequent saves keep the activity outcome and drop its camera summary.

MediaPipe Face Landmarker runs in the browser. FocusFlow saves session aggregates only. There is no audio capture, video upload, stored image, or stored landmark stream. The app loads version-pinned model assets before requesting the camera. Live camera access requires HTTPS or a local development origin.

Reports show calibrated screen-directed gaze duration, an estimated fixation ratio, tracking coverage, mean head yaw/pitch/roll, eye aspect ratio (EAR), blink counts, blink rate and mean blink duration. A low-coverage or uncalibrated run may yield no camera summary. The chart and CSV use the same report selection. Estimates are sensitive to camera position, lighting, occlusion, glasses and frame rate.

The current method uses heuristic thresholds on landmark and head-pose estimates. Screen-directed gaze uses a center calibration and does not locate gaze on individual activity elements. The [Engagnition collection](https://springernature.figshare.com/collections/Engagnition_A_multi-dimensional_dataset_for_engagement_recognition_of_children_with_autism_spectrum_disorder/6879628) is the planned validation resource. Training, participant-held-out evaluation, and checking performance across devices and age groups are separate milestones. Use these reports as descriptive observations only.

To check the camera in the browser, opt in with a consenting adult test account or open the child demo. Complete calibration, then play for several seconds with enough face visibility to save a summary. Check the adult report, CSV, pause behavior, and that the camera indicator turns off after the activity. The parent and educator demo reports include fictional camera data.


## Engagnition benchmark

Download the public [Engagnition archive](https://springernature.figshare.com/articles/dataset/Engagnition_A_multi-dimensional_dataset_for_engagement_recognition_of_children_with_autism_spectrum_disorder/24305908) outside the repository and run `python3 research/engagnition_baseline.py /path/to/engagnition.zip`. It aligns the published gaze and engagement streams, uses five-second windows with at least 80% paired data, and compares training-set majority with a learned gaze-only baseline. Both conditions for each participant are held out together. This measures the relationship between human annotations. A webcam engagement model requires matching camera features and independent labels.

See the [launch plan](ROADMAP.md) for the remaining pilot and release gates.

## Present the live app on two devices

Sign in to the parent workspace, create a sample learner, allow camera measurement if needed, and assign an activity. In **Learner access**, use **Copy private play link** to open that learner on a phone or laptop with one tap. The link carries the revocable child play code. Share it only with the intended device or presenter. Replacing the child code invalidates earlier links. Adult passwords stay in normal Supabase sign-in, where the browser retains the authenticated session.

Saved activity and camera summaries sync through Supabase. On the parent or linked educator device, open Reports after the activity is saved. The public fictional demo remains available for a walkthrough without real accounts.

## Project lineage and hosting

Learning Hub is a separate implementation of the [original FocusFlow project](https://github.com/divyanshu-dev02/FocusFlow). It uses the existing FocusFlow Supabase project with separate `hub_` tables and migrations. The original app and its data remain in place.

The Vercel project for this repository is `focusflow-learning-hub`. Its Vite build uses the Supabase URL and publishable key configured in Vercel for each environment. The production and preview builds should use only the Supabase publishable credential.

The presentation report keeps correct answers, attempts and completion separate from camera estimates. Limited tracking is labeled explicitly. The demo's 60% usable-gaze coverage threshold is provisional. Task-area fixation, age-specific matched game/puzzle blocks, adult context logging, and test–retest progress comparisons still require protocol design and validation.
