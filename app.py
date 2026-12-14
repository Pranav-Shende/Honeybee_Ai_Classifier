import os
import jwt
from functools import wraps
from jwt import PyJWKClient
from dotenv import load_dotenv
from pathlib import Path
from uuid import uuid4
import subprocess
import time

import imageio_ffmpeg
import cv2
import numpy as np
from flask import Flask, jsonify, render_template, request, url_for
from PIL import Image
from ultralytics import YOLO
import torch

torch.set_num_threads(1)
torch.set_num_interop_threads(1)
cv2.setNumThreads(0)

app = Flask(__name__)

BASE_DIR = Path(__file__).resolve().parent
STATIC_DIR = BASE_DIR / "static"
UPLOAD_DIR = STATIC_DIR / "uploads"
RESULT_DIR = STATIC_DIR / "results"

UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
RESULT_DIR.mkdir(parents=True, exist_ok=True)

app.config["MAX_CONTENT_LENGTH"] = 200 * 1024 * 1024

MODEL_PATH = BASE_DIR / "best1.pt"
model = None


def ensure_model_loaded():
    global model

    if model is None and MODEL_PATH.exists():
        model = YOLO(str(MODEL_PATH))

    return model


IMAGE_EXTENSIONS = {"jpg", "jpeg", "png", "webp"}
VIDEO_EXTENSIONS = {"mp4", "mov", "avi", "mkv", "webm"}


def has_extension(filename, allowed):
    return (
        "." in filename
        and filename.rsplit(".", 1)[1].lower() in allowed
    )


def class_name(class_id):
    names = model.names
    if isinstance(names, dict):
        return str(names.get(class_id, f"class_{class_id}"))
    return str(names[class_id])


def require_auth(view_function):
    @wraps(view_function)
    def wrapped(*args, **kwargs):
        if jwks_client is None:
            return jsonify({"error": "Supabase is not configured."}), 503

        auth_header = request.headers.get("Authorization", "")
        if not auth_header.startswith("Bearer "):
            return jsonify({"error": "Authentication required."}), 401

        token = auth_header.split(" ", 1)[1].strip()

        try:
            signing_key = jwks_client.get_signing_key_from_jwt(token)

            payload = jwt.decode(
                token,
                signing_key.key,
                algorithms=["ES256"],
                audience="authenticated",
                issuer=SUPABASE_ISSUER
            )

            if not payload.get("sub"):
                return jsonify({"error": "Invalid user token."}), 401

        except jwt.PyJWTError:
            return jsonify({"error": "Invalid or expired session. Please sign in again."}), 401
        except Exception:
            app.logger.exception("Supabase token verification failed")
            return jsonify({"error": "Authentication verification failed."}), 503

        return view_function(*args, **kwargs)

    return wrapped


@app.route("/")
def index():
    return render_template("index.html")


@app.route("/api/status")
def status():
    weights_available = MODEL_PATH.exists()
    return jsonify({
        "model_loaded": weights_available,
        "model": MODEL_PATH.name if weights_available else None
    })


@app.route("/api/detect-image", methods=["POST"])
@require_auth
def detect_image():
    if ensure_model_loaded() is None:
        return jsonify({"error": "Model weights best1.pt were not found."}), 503

    file = request.files.get("file")
    if file is None or not file.filename:
        return jsonify({"error": "Please select an image."}), 400

    if not has_extension(file.filename, IMAGE_EXTENSIONS):
        return jsonify({"error": "Unsupported image format."}), 400

    try:
        image = Image.open(file.stream).convert("RGB")
        image_bgr = cv2.cvtColor(np.array(image), cv2.COLOR_RGB2BGR)

        confidence = float(request.form.get("confidence", 0.42))
        confidence = max(0.05, min(confidence, 0.95))

        result = model.predict(
            image_bgr,
            conf=confidence,
            iou=0.45,
            agnostic_nms=True,
            imgsz=640,
            verbose=False
        )[0]



        counts = {}
        detections = []

        if result.boxes is not None:
            for box, cls, conf in zip(
                result.boxes.xyxy.cpu().numpy(),
                result.boxes.cls.cpu().numpy().astype(int),
                result.boxes.conf.cpu().numpy()
            ):
                name = class_name(int(cls))
                counts[name] = counts.get(name, 0) + 1
                detections.append({
                    "class": name,
                    "confidence": round(float(conf), 4),
                    "box": [round(float(v), 2) for v in box]
                })

        output_name = f"{uuid4().hex}.jpg"
        output_path = RESULT_DIR / output_name

        if not cv2.imwrite(str(output_path), result.plot()):
            return jsonify({"error": "Could not save the result image."}), 500

        return jsonify({
            "success": True,
            "result_url": url_for("static", filename=f"results/{output_name}"),
            "total_bees_detected": len(detections),
            "class_counts": counts,
            "detections": detections
        })

    except Exception:
        app.logger.exception("Image detection failed")
        return jsonify({"error": "Image processing failed."}), 500


@app.route("/api/process-video", methods=["POST"])
@require_auth
def process_video():
    if ensure_model_loaded() is None:
        return jsonify({"error": "Model weights best1.pt were not found."}), 503

    file = request.files.get("video")
    if file is None or not file.filename:
        return jsonify({"error": "Please select a video."}), 400

    if not has_extension(file.filename, VIDEO_EXTENSIONS):
        return jsonify({"error": "Unsupported video format."}), 400

    input_path = None
    output_path = None
    converted_path = None
    cap = None
    writer = None

    try:
        confidence = float(request.form.get("confidence", 0.42))
        confidence = max(0.05, min(confidence, 0.95))

        # Read user-calibrated normalized rectangle [0.0 .. 1.0]
        wx1 = max(0.0, min(0.95, float(request.form.get("wall_x1", 0.08))))
        wy1 = max(0.0, min(0.95, float(request.form.get("wall_y1", 0.48))))
        wx2 = max(wx1 + 0.05, min(1.0, float(request.form.get("wall_x2", 0.78))))
        wy2 = max(wy1 + 0.05, min(1.0, float(request.form.get("wall_y2", 0.70))))

        input_path = UPLOAD_DIR / f"{uuid4().hex}_{Path(file.filename).name}"
        output_name = f"{uuid4().hex}.mp4"
        output_path = RESULT_DIR / output_name

        file.save(input_path)

        cap = cv2.VideoCapture(str(input_path))
        if not cap.isOpened():
            return jsonify({
                "error": "Could not open this video. Try converting it to MP4."
            }), 400

        fps = cap.get(cv2.CAP_PROP_FPS)
        if not fps or fps <= 0:
            fps = 25.0

        width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
        height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
        total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))

        if width <= 0 or height <= 0:
            return jsonify({"error": "Invalid video dimensions."}), 400

        # Sample at ~10 FPS for reliable ByteTrack ID persistence across frames
        # Sample at ~20 FPS so fast-launching bees are captured before leaving the frame
        target_tracking_fps = 20.0
        frame_interval = max(1, round(fps / target_tracking_fps))
        max_processed_frames = 600
        if (total_frames / frame_interval) > max_processed_frames:
            frame_interval = max(1, round(total_frames / max_processed_frames))

        output_fps = fps / frame_interval

        # Convert normalized box coordinates to pixel coordinates
        wall_left = int(width * wx1)
        wall_top = int(height * wy1)
        wall_right = int(width * wx2)
        wall_bottom = int(height * wy2)

        writer = cv2.VideoWriter(
            str(output_path),
            cv2.VideoWriter_fourcc(*"mp4v"),
            output_fps,
            (width, height)
        )

        if not writer.isOpened():
            return jsonify({
                "error": "Could not create output video on this system."
            }), 500

        # State tracking per track_id using body center (cx, cy)
        track_history = {}          # track_id -> list of (cx, cy, state, processed_frame)
        track_meta = {}             # track_id -> {"name": str, "last_frame": int}
        unique_bees = {}
        counted_track_ids = set()   # Each track_id can be counted AT MOST ONCE (either IN or OUT)
        recent_counted_spots = []   # List of (cx, cy, processed_frame) to block flicker ID-switch duplicates
        crossings = {
            "IN": {"Normal bees": 0, "Pollen bees": 0},
            "OUT": {"Normal bees": 0, "Pollen bees": 0}
        }

        def point_in_wall(cx, cy):
            effective_bottom = max(wall_top + 8, wall_bottom - 6)
            return (wall_left <= cx <= wall_right) and (wall_top <= cy <= effective_bottom)

        def is_duplicate_flicker(cx, cy, frame_num):
            # Ignore if another bee was already counted within 28px in the last 12 frames (ID switch on same bee)
            for sx, sy, sframe in recent_counted_spots:
                if (frame_num - sframe) <= 12:
                    if ((cx - sx) ** 2 + (cy - sy) ** 2) ** 0.5 <= 28:
                        return True
            return False

        def record_crossing(tid, direction, bee_name, cx, cy, frame_num):
            if tid in counted_track_ids:
                return
            # Domain rule: Pollen bees only enter the hive, never exit with pollen
            if direction == "OUT" and bee_name == "Pollen bees":
                return
            if is_duplicate_flicker(cx, cy, frame_num):
                counted_track_ids.add(tid)
                return

            if bee_name not in crossings[direction]:
                crossings[direction][bee_name] = 0
            crossings[direction][bee_name] += 1
            counted_track_ids.add(tid)
            recent_counted_spots.append((cx, cy, frame_num))

        tracker_cfg = (
            str(BASE_DIR / "botsort_bees.yaml")
            if (BASE_DIR / "botsort_bees.yaml").exists()
            else (
                str(BASE_DIR / "bytetrack_bees.yaml")
                if (BASE_DIR / "bytetrack_bees.yaml").exists()
                else "bytetrack.yaml"
            )
        )

        processed_frames = 0
        detection_totals = {}
        frame_index = 0
        start_time = time.perf_counter()

        if getattr(model, "predictor", None) is not None and hasattr(model.predictor, "trackers"):
            for tracker in model.predictor.trackers:
                tracker.reset()

        while True:
            ok, frame = cap.read()
            if not ok:
                break

            current_index = frame_index
            frame_index += 1

            if current_index % frame_interval != 0:
                continue

            result = model.track(
                frame,
                persist=True,
                tracker=tracker_cfg,
                conf=confidence,
                iou=0.45,
                agnostic_nms=True,
                imgsz=640,
                verbose=False
            )[0]

            

            annotated = result.plot()
            overlay = annotated.copy()

            cv2.rectangle(
                overlay,
                (wall_left, wall_top),
                (wall_right, wall_bottom),
                (0, 165, 255),
                -1
            )
            annotated = cv2.addWeighted(overlay, 0.25, annotated, 0.75, 0)

            cv2.rectangle(
                annotated,
                (wall_left, wall_top),
                (wall_right, wall_bottom),
                (0, 165, 255),
                2
            )

            cv2.putText(
                annotated,
                "VIRTUAL WALL",
                (wall_left, max(22, wall_top - 8)),
                cv2.FONT_HERSHEY_SIMPLEX,
                0.65,
                (0, 165, 255),
                2
            )

            boxes = result.boxes
            active_ids_this_frame = set()

            if boxes is not None:
                for cls_id in boxes.cls.cpu().numpy().astype(int):
                    name = class_name(int(cls_id))
                    detection_totals[name] = detection_totals.get(name, 0) + 1

                if boxes.id is not None:
                    ids = boxes.id.cpu().numpy().astype(int)
                    xyxy = boxes.xyxy.cpu().numpy()
                    classes = boxes.cls.cpu().numpy().astype(int)

                    for track_id, box, cls_id in zip(ids, xyxy, classes):
                        active_ids_this_frame.add(track_id)
                        bx1, by1, bx2, by2 = box
                        cx = int((bx1 + bx2) / 2)
                        cy = int((by1 + by2) / 2)
                        name = class_name(int(cls_id))
                        unique_bees[track_id] = name

                        state = "INSIDE" if point_in_wall(cx, cy) else "OUTSIDE"
                        history = track_history.setdefault(track_id, [])
                        history.append((cx, cy, state, processed_frames))
                        track_meta[track_id] = {"name": name, "last_frame": processed_frames}

                        dot_color = (0, 255, 255) if state == "INSIDE" else (255, 255, 255)
                        cv2.circle(annotated, (cx, cy), 4, dot_color, -1)

                        # Compare against the track's INITIAL state (not jittery frame-by-frame flips)
                        if len(history) >= 2 and track_id not in counted_track_ids:
                            first_x, first_y, first_state, _ = history[0]

                            # Started OUTSIDE on landing board and moved INSIDE entrance plate -> IN
                            if first_state == "OUTSIDE" and state == "INSIDE":
                                record_crossing(track_id, "IN", name, cx, cy, processed_frames)

                            # Started INSIDE entrance plate and moved OUTSIDE onto landing board -> OUT
                            elif first_state == "INSIDE" and state == "OUTSIDE":
                                if (cy - first_y) >= 4 or abs(cx - first_x) >= 6:
                                    record_crossing(track_id, "OUT", name, cx, cy, processed_frames)

            # Catch fast takeoffs ONLY when a track was seen for >= 3 frames moving outward and vanished
            for tid, meta in track_meta.items():
                if tid in active_ids_this_frame or tid in counted_track_ids:
                    continue
                frames_missing = processed_frames - meta["last_frame"]
                if frames_missing == 4:
                    hist = track_history.get(tid, [])
                    if len(hist) < 3:
                        continue
                    first_x, first_y, first_state, _ = hist[0]
                    last_x, last_y, last_state, _ = hist[-1]
                    bee_name = meta["name"]

                    if first_state == "INSIDE" and last_state == "INSIDE":
                        if bee_name == "Pollen bees":
                            # Pollen bee crawled into a slot (moved upward: last_y < first_y)
                            if (first_y - last_y) >= 4:
                                record_crossing(tid, "IN", bee_name, last_x, last_y, processed_frames)
                        else:
                            # Normal bee moved outward toward landing board (last_y > first_y) before taking off
                            if (last_y - first_y) >= 5:
                                record_crossing(tid, "OUT", bee_name, last_x, last_y, processed_frames)

            total_in = sum(crossings["IN"].values())
            total_out = sum(crossings["OUT"].values())

            cv2.putText(
                annotated,
                f"IN: {total_in} | OUT: {total_out} | TOTAL: {total_in + total_out}",
                (20, 35),
                cv2.FONT_HERSHEY_SIMPLEX,
                0.75,
                (0, 255, 0),
                2
            )

            writer.write(annotated)
            processed_frames += 1

        elapsed_seconds = time.perf_counter() - start_time
        processing_fps = (
            processed_frames / elapsed_seconds
            if elapsed_seconds > 0 else 0
        )

        cap.release()
        cap = None
        writer.release()
        writer = None

        input_path.unlink(missing_ok=True)

        if processed_frames == 0 or not output_path.exists():
            output_path.unlink(missing_ok=True)
            return jsonify({"error": "No video frames could be processed."}), 400

        converted_path = output_path.with_name(
            output_path.stem + "_h264.mp4"
        )

        try:
            ffmpeg_exe = imageio_ffmpeg.get_ffmpeg_exe()

            subprocess.run(
                [
                    ffmpeg_exe,
                    "-y",
                    "-i", str(output_path),
                    "-c:v", "libx264",
                    "-pix_fmt", "yuv420p",
                    "-movflags", "+faststart",
                    "-an",
                    str(converted_path)
                ],
                check=True,
                capture_output=True,
                text=True
            )

            if not converted_path.exists() or converted_path.stat().st_size == 0:
                raise RuntimeError("Converted video is empty.")

            output_path.unlink(missing_ok=True)
            converted_path.replace(output_path)

        except Exception:
            app.logger.exception("MP4 conversion failed")
            converted_path.unlink(missing_ok=True)
            output_path.unlink(missing_ok=True)
            return jsonify({
                "error": "Video was processed, but browser-compatible encoding failed."
            }), 500

        total_in = sum(crossings["IN"].values())
        total_out = sum(crossings["OUT"].values())
        total_crossings = total_in + total_out
        crossing_track_ids = counted_track_ids
        non_crossing_tracks = len(set(unique_bees.keys()) - crossing_track_ids)

        return jsonify({
            "success": True,
            "result_url": url_for("static", filename=f"results/{output_name}"),
            "processed_frames": processed_frames,
            "source_frames": total_frames,
            "sampling_interval": frame_interval,
            "target_frames": max_processed_frames,
            "processing_seconds": round(elapsed_seconds, 2),
            "processing_fps": round(processing_fps, 2),
            "unique_tracks_seen": total_crossings,
            "raw_unique_tracks_seen": len(unique_bees),
            "total_in": total_in,
            "total_out": total_out,
            "total_crossings": total_crossings,
            "non_crossing_tracks": non_crossing_tracks,
            "detection_totals_across_frames": detection_totals,
            "unique_tracks_by_class": {
                name: crossings["IN"].get(name, 0) + crossings["OUT"].get(name, 0)
                for name in ("Normal bees", "Pollen bees")
            },
            "crossings": crossings,
            "wall_box_normalized": {"x1": wx1, "y1": wy1, "x2": wx2, "y2": wy2},
            "note": (
                f"Total crossings: {total_in} IN + {total_out} OUT = {total_crossings}. "
                f"({non_crossing_tracks} landing-board tracks did not cross the entrance plate.)"
            )
        })

    except Exception:
        app.logger.exception("Video processing failed")
        return jsonify({
            "error": "Video processing failed. Check the server log."
        }), 500

    finally:
        if cap is not None:
            cap.release()
        if writer is not None:
            writer.release()
        if input_path is not None:
            input_path.unlink(missing_ok=True)


@app.route("/api/config")
def public_config():
    return jsonify({
        "supabase_url": os.getenv("SUPABASE_URL"),
        "supabase_publishable_key": os.getenv("SUPABASE_PUBLISHABLE_KEY")
    })


@app.route("/login")
def login_page():
    return render_template("login.html")


@app.route("/register")
def register_page():
    return render_template("register.html")


@app.errorhandler(413)
def file_too_large(error):
    return jsonify({"error": "File exceeds the 200 MB upload limit."}), 413


load_dotenv(BASE_DIR / ".env")

SUPABASE_URL = os.getenv("SUPABASE_URL", "").rstrip("/")
SUPABASE_ISSUER = f"{SUPABASE_URL}/auth/v1"

jwks_client = (
    PyJWKClient(f"{SUPABASE_ISSUER}/.well-known/jwks.json")
    if SUPABASE_URL
    else None
)


@app.route("/health", methods=["GET"])
def health():
    return {"status": "healthy"}, 200


if __name__ == "__main__":
    app.run(debug=True) 