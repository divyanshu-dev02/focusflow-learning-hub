import { useEffect, useRef, useState } from "react";
import type { FaceLandmarker } from "@mediapipe/tasks-vision";
import { Camera, CameraOff } from "lucide-react";
import type { Pose } from "./measurement";
import { CameraMeasurements, readObservation } from "./measurement";

const wasm = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.32/wasm";
const modelAssetPath = "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task";

function cameraErrorMessage(error: unknown) {
  const name = error instanceof Error ? error.name : "";
  switch (name) {
    case "NotAllowedError": return "Camera access is blocked. Check this site's camera permission or keep playing without it.";
    case "NotFoundError": return "No camera was found. Check your device or keep playing without it.";
    case "NotReadableError": return "The camera is busy. Close other apps using it and try again.";
    case "OverconstrainedError": return "This camera could not use the requested video settings. Try another camera or keep playing.";
    case "SecurityError": return "Camera access is blocked here. Open FocusFlow directly in an HTTPS browser.";
    default: return "Camera setup could not finish. Try again or keep playing without it.";
  }
}

export function CameraSession({ enabled, allowed, measurements, onStop, checkConsent }: {
  enabled: boolean;
  allowed: boolean;
  measurements: CameraMeasurements;
  onStop: () => void;
  checkConsent: () => Promise<boolean>;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [live, setLive] = useState<{ direction?: string; pose: Pose; blinks: number; forward: number }>();
  const lastDisplay = useRef(0);
  const [status, setStatus] = useState("Starting camera…");
  useEffect(() => {
    if (!enabled || !allowed) return;
    let stopped = false;
    let media: MediaStream | undefined;
    let detector: FaceLandmarker | undefined;
    let frame = 0;
    let consentTimer = 0;
    let last = 0;
    let lastVideoTime = -1;
    const element = video.current;

    function stop() {
      stopped = true;
      cancelAnimationFrame(frame);
      clearInterval(consentTimer);
      media?.getTracks().forEach((track) => {
        track.removeEventListener("ended", onCameraEnded);
        track.stop();
      });
      detector?.close();
      detector = undefined;
      if (element) element.srcObject = null;
      measurements.resetContinuity();
    }

    function fail(message: string) {
      stop();
      setStatus(message);
      onStop();
    }

    function onCameraEnded() {
      if (!stopped) fail("The camera disconnected. Turn it on again or keep playing.");
    }

    function sample(time: number) {
      if (stopped || !element || !detector) return;
      try {
        if (element.readyState >= 2 && time - last >= 62 && element.currentTime !== lastVideoTime) {
          last = time;
          lastVideoTime = element.currentTime;
          const result = detector.detectForVideo(element, time);
          const points = result.faceLandmarks.length === 1 ? result.faceLandmarks[0] : undefined;
          const matrix = result.facialTransformationMatrixes[0]?.data;
          const observation = points && matrix ? readObservation(points, matrix, element.videoWidth, element.videoHeight) : null;
          measurements.record(time, observation);
          if (!observation || time - lastDisplay.current >= 180) {
            lastDisplay.current = time;
            setLive(observation && measurements.ready ? {
              direction: measurements.direction(observation),
              pose: observation,
              blinks: measurements.blinkCount,
              forward: measurements.forwardSeconds,
            } : undefined);
          }
          setStatus(measurements.ready ?
            observation ? "Camera on · Measuring on this device" :
              result.faceLandmarks.length > 1 ? "Camera on · Keep one person in the frame" : "Camera on · Keep your face centered in good light" :
            `Look at the center of the screen to calibrate · ${measurements.calibrationProgress}%`);
        }
        frame = requestAnimationFrame(sample);
      } catch { fail("Camera measurement stopped. You can still play."); }
    }

    async function start() {
      try {
        if (!element || !navigator.mediaDevices?.getUserMedia) {
          fail("Camera access is unavailable here. Open FocusFlow directly in an HTTPS browser.");
          return;
        }
        if (!await checkConsent()) {
          if (!stopped) fail("Camera measurement is turned off by your parent.");
          return;
        }
        if (stopped) return;
        setLive(undefined);
        setStatus("Loading camera tools…");
        const { FaceLandmarker, FilesetResolver } = await import("@mediapipe/tasks-vision");
        const files = await FilesetResolver.forVisionTasks(wasm);
        if (stopped) return;
        const landmarker = await FaceLandmarker.createFromOptions(files, {
          baseOptions: { modelAssetPath }, runningMode: "VIDEO", numFaces: 2,
          outputFacialTransformationMatrixes: true, minFaceDetectionConfidence: .6, minTrackingConfidence: .6,
        });
        if (stopped) { landmarker.close(); return; }
        detector = landmarker;
        setStatus("Waiting for camera permission…");
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: false, video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 20, max: 24 } },
        });
        if (stopped) { stream.getTracks().forEach((track) => track.stop()); return; }
        media = stream;
        stream.getVideoTracks().forEach((track) => track.addEventListener("ended", onCameraEnded, { once: true }));
        element.srcObject = stream;
        await element.play();
        if (stopped) return;
        frame = requestAnimationFrame(sample);
        consentTimer = window.setInterval(() => {
          void checkConsent().then((current) => {
            if (!stopped && !current) fail("Camera measurement was turned off by your parent.");
          }).catch(() => {
            if (!stopped) fail("Camera measurement stopped because consent could not be checked.");
          });
        }, 15000);
      } catch (error) { if (!stopped) fail(cameraErrorMessage(error)); }
    }
    function onVisibility() { if (document.hidden && !stopped) fail("Camera turned off while the page was hidden."); }
    document.addEventListener("visibilitychange", onVisibility);
    void start();
    return () => { document.removeEventListener("visibilitychange", onVisibility); stop(); };
  }, [allowed, checkConsent, enabled, measurements, onStop]);

  return <div className="camera-state">
    {enabled ? <Camera size={17}/> : <CameraOff size={17}/>}
    <span role="status">{!enabled && status.startsWith("Camera on") ? "Camera is off." : status}</span>
    <div className="camera-monitor" hidden={!enabled}>
      <video ref={video} muted playsInline aria-label="Local camera preview"/>
      <dl className="camera-live-metrics">
        <div><dt>Head direction</dt><dd>{live?.direction ?? "—"}</dd>
          <small>{live ? `Yaw ${live.pose.yaw.toFixed(0)}° · Pitch ${live.pose.pitch.toFixed(0)}° · Roll ${live.pose.roll.toFixed(0)}°` : "Waiting for usable face tracking"}</small></div>
        <div><dt>Blinks detected</dt><dd>{live?.blinks ?? "—"}</dd><small>Estimated count</small></div>
        <div><dt>Head facing forward</dt><dd>{live ? `${live.forward}s` : "—"}</dd><small>Time facing the calibrated direction</small></div>
      </dl>
    </div>
  </div>;
}
