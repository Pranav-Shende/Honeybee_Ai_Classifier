import zipfile
from pathlib import Path
import yaml
import torch
from ultralytics import YOLO

# ================= CONFIGURATION =================
ZIP_PATH = Path(r"C:\Users\prana\Downloads\Honeybee_AI\Honey_Bee_Annotation.v1i.yolo26.zip")  # <-- Update to your exact ZIP filename
EXTRACT_DIR = Path(r"C:\Users\prana\Downloads\Honeybee_AI\datasets")

# Use "yolo26n.pt" for faster training & fastest CPU inference, or "yolo26s.pt" for slightly higher accuracy
MODEL_WEIGHTS = "yolo26n.pt"
EPOCHS = 60          # With 22,000 images, 50-60 epochs is plenty (patience=15 stops early if converged)
IMG_SIZE = 640
BATCH_SIZE = 8       # Safe for 4 GB VRAM on RTX 2050 (drop to 4 only if you use yolo26s.pt and hit OOM)
WORKERS = 2          # Safe for Windows multiprocessing
# =================================================


def extract_and_fix_yaml(zip_path: Path, extract_dir: Path) -> Path:
    if not zip_path.exists():
        raise FileNotFoundError(f"ZIP file not found at: {zip_path}")

    if not extract_dir.exists() or not any(extract_dir.iterdir()):
        print(f"Extracting {zip_path.name} ({zip_path.stat().st_size / (1024**3):.2f} GB)...")
        extract_dir.mkdir(parents=True, exist_ok=True)
        with zipfile.ZipFile(zip_path, "r") as zf:
            zf.extractall(extract_dir)
        print("Extraction complete.")
    else:
        print(f"Using already extracted dataset in: {extract_dir}")

    yaml_files = list(extract_dir.rglob("data.yaml"))
    if not yaml_files:
        raise FileNotFoundError(f"No data.yaml found inside {extract_dir}")

    data_yaml_path = yaml_files[0]
    dataset_root = data_yaml_path.parent.resolve()

    with open(data_yaml_path, "r", encoding="utf-8") as f:
        data_cfg = yaml.safe_load(f)

    # Merge duplicate class names into 0 -> "Normal bees", 1 -> "Pollen bees"
    raw_names = data_cfg.get("names", [])
    if isinstance(raw_names, dict):
        id_to_raw = {int(k): str(v) for k, v in raw_names.items()}
    else:
        id_to_raw = {idx: str(name) for idx, name in enumerate(raw_names)}

    id_remap = {}
    for old_id, raw_name in id_to_raw.items():
        lowered = raw_name.strip().lower()
        if "pollen" in lowered:
            id_remap[old_id] = 1
        elif "normal" in lowered:
            id_remap[old_id] = 0
        else:
            raise ValueError(f"Unexpected class name '{raw_name}' (ID {old_id}) in data.yaml")

    # Rewrite all label .txt files if more than 2 classes were exported
    if len(id_to_raw) != 2 or any(k != v for k, v in id_remap.items()):
        print(f"Remapping {len(id_to_raw)} duplicate classes -> 2 clean classes...")
        remapped_files = 0
        for split_folder in ("train", "valid", "val", "test"):
            labels_dir = dataset_root / split_folder / "labels"
            if not labels_dir.exists():
                continue
            for txt_path in labels_dir.glob("*.txt"):
                lines = txt_path.read_text(encoding="utf-8").splitlines()
                new_lines = []
                changed = False
                for line in lines:
                    parts = line.strip().split()
                    if not parts:
                        continue
                    old_cls = int(float(parts[0]))
                    new_cls = id_remap[old_cls]
                    if new_cls != old_cls:
                        changed = True
                    new_lines.append(f"{new_cls} " + " ".join(parts[1:]))
                if changed:
                    txt_path.write_text("\n".join(new_lines) + ("\n" if new_lines else ""), encoding="utf-8")
                    remapped_files += 1

        # Remove stale Ultralytics label caches so YOLO scans the remapped labels
        for cache_file in dataset_root.rglob("*.cache"):
            cache_file.unlink(missing_ok=True)
        print(f"Updated {remapped_files} label files and cleared old .cache files.")

    data_cfg["path"] = str(dataset_root)
    data_cfg["nc"] = 2
    data_cfg["names"] = ["Normal bees", "Pollen bees"]

    for split in ("train", "val", "valid", "test"):
        if split in data_cfg:
            folder_name = "valid" if split in ("val", "valid") and (dataset_root / "valid").exists() else split
            img_dir = dataset_root / folder_name / "images"
            if img_dir.exists():
                key = "val" if split in ("val", "valid") else split
                data_cfg[key] = f"{folder_name}/images"

    fixed_yaml_path = dataset_root / "data_fixed.yaml"
    with open(fixed_yaml_path, "w", encoding="utf-8") as f:
        yaml.safe_dump(data_cfg, f, sort_keys=False)

    print(f"Prepared dataset config: {fixed_yaml_path}")
    print(f"Classes ({data_cfg.get('nc')}): {data_cfg.get('names')}")
    return fixed_yaml_path

def main():
    if not torch.cuda.is_available():
        raise RuntimeError(
            "CUDA GPU not detected! Install CUDA PyTorch before training 22,000 images:\n"
            "pip install torch torchvision --index-url https://download.pytorch.org/whl/cu124"
        )

    gpu_name = torch.cuda.get_device_name(0)
    vram_gb = torch.cuda.get_device_properties(0).total_memory / (1024**3)
    print(f"Training on GPU: {gpu_name} ({vram_gb:.1f} GB VRAM)")

    fixed_yaml = extract_and_fix_yaml(ZIP_PATH, EXTRACT_DIR)

    # Load pretrained YOLO26 model
    model = YOLO(MODEL_WEIGHTS)

    # Train with RTX 2050 4GB VRAM optimizations
    results = model.train(
        data=str(fixed_yaml),
        epochs=EPOCHS,
        patience=15,          # Early stopping if val mAP doesn't improve for 15 epochs
        imgsz=IMG_SIZE,
        batch=BATCH_SIZE,
        device=0,             # RTX 2050 GPU
        workers=WORKERS,      # Prevents Windows RAM / multiprocessing crashes
        amp=True,             # FP16 mixed precision (cuts VRAM usage ~40%)
        cache=False,          # Streams from SSD so 22k images don't overflow system RAM
        close_mosaic=10,      # Disables mosaic augmentation in final 10 epochs for crisp bounding boxes
        project="runs/honeybee_yolo26",
        name="rtx2050_22k",
        exist_ok=True,
        save=True,
        save_period=10,       # Saves a checkpoint every 10 epochs in case of power/sleep interruption
        plots=True
    )

    best_weights = Path(results.save_dir) / "weights" / "best.pt"
    print(f"\nTraining finished! Best weights saved at:\n{best_weights}")

    # Run final evaluation on the test split (if present in data_fixed.yaml)
    metrics = model.val(data=str(fixed_yaml), split="test", batch=BATCH_SIZE, imgsz=IMG_SIZE)
    print(f"Test mAP@50: {metrics.box.map50:.4f} | mAP@50-95: {metrics.box.map:.4f}")


if __name__ == "__main__":
    main()