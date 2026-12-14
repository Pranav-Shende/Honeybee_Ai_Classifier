import random
import zipfile
from collections import Counter
from pathlib import Path
import yaml

BASE_DIR = Path(r"C:\Users\prana\Downloads\Honeybee_AI")
OUT_ZIP = BASE_DIR / "honeybee_merged_80_10_10.zip"
SEED = 42
IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".webp"}


SELECTED_ZIPS = [
    "Honeybee_AI_Project.v7i.yolo26.zip",
    "beeees.v2i.yolo26.zip",
    "Idea-Lab.yolo26.zip",
    "Honey_Bee_Annotation.yolo26 (1).zip",
    "bees.v1i.yolo26.zip",
    "bees4.v1i.yolo26.zip",
]

ZIP_FILES = [
    BASE_DIR / (name if name.lower().endswith(".zip") else f"{name}.zip")
    for name in SELECTED_ZIPS
]


def build_id_map(zf: zipfile.ZipFile) -> dict[str, str]:
    yaml_files = [n for n in zf.namelist() if n.endswith("data.yaml")]
    if not yaml_files:
        raise ValueError(f"No data.yaml found in {zf.filename}")

    # Prefer a data.yaml with more classes (e.g., nc=6 over a partially overwritten nc=2)
    best_names = None
    for yf in yaml_files:
        cfg = yaml.safe_load(zf.read(yf).decode("utf-8"))
        names = cfg.get("names", [])
        if best_names is None or len(names) > len(best_names):
            best_names = names

    if isinstance(best_names, dict):
        return {str(k): ("1" if "pollen" in str(v).lower() else "0") for k, v in best_names.items()}
    return {str(i): ("1" if "pollen" in str(v).lower() else "0") for i, v in enumerate(best_names)}


def main():
    missing = [zp.name for zp in ZIP_FILES if not zp.exists()]
    if missing:
        raise FileNotFoundError(f"These specified ZIP files were not found in {BASE_DIR}: {missing}")

    print(f"Merging {len(ZIP_FILES)} selected ZIP file(s):")
    for zp in ZIP_FILES:
        print(f"  - {zp.name}")

    records = {}  # unique_key -> {"img_name": str, "lbl_name": str, "img_bytes": bytes, "label_txt": str}

    for zp in ZIP_FILES:
        print(f"\nReading {zp.name}...")
        with zipfile.ZipFile(zp, "r") as zf:
            id_map = build_id_map(zf)
            imgs = {}
            lbls = {}

            for info in zf.infolist():
                if info.is_dir():
                    continue
                p = Path(info.filename)
                norm_path = f"/{info.filename.replace(chr(92), '/')}"
                if "/images/" in norm_path and p.suffix.lower() in IMAGE_EXTS:
                    imgs[p.stem] = (p.name, zf.read(info.filename))
                elif "/labels/" in norm_path and p.suffix.lower() == ".txt":
                    lbls[p.stem] = zf.read(info.filename).decode("utf-8")

            added = 0
            for stem, (img_name, img_bytes) in imgs.items():
                raw_txt = lbls.get(stem, "")
                remapped_lines = []
                for line in raw_txt.splitlines():
                    parts = line.strip().split()
                    if len(parts) == 5 and parts[0] in id_map:
                        remapped_lines.append(f"{id_map[parts[0]]} " + " ".join(parts[1:]))
                clean_txt = ("\n".join(remapped_lines) + "\n") if remapped_lines else ""

                # Prefix with ZIP stem so images from different exports never overwrite each other
                unique_key = f"{zp.stem}__{stem}"
                records[unique_key] = {
                    "img_name": f"{zp.stem}__{img_name}",
                    "lbl_name": f"{zp.stem}__{stem}.txt",
                    "img_bytes": img_bytes,
                    "label_txt": clean_txt,
                }
                added += 1

            print(f"  -> Collected {added} images | Class ID map: {id_map}")

    keys = list(records.keys())
    random.Random(SEED).shuffle(keys)

    n = len(keys)
    n_train = int(n * 0.80)
    n_valid = int(n * 0.10)

    splits = {
        "train": keys[:n_train],
        "valid": keys[n_train : n_train + n_valid],
        "test": keys[n_train + n_valid :],
    }

    box_counts = {"train": Counter(), "valid": Counter(), "test": Counter()}

    print(f"\nWriting {OUT_ZIP.name} ({n} total images)...")
    with zipfile.ZipFile(OUT_ZIP, "w", compression=zipfile.ZIP_STORED) as zout:
        for split_name, split_keys in splits.items():
            for k in split_keys:
                item = records[k]
                zout.writestr(f"{split_name}/images/{item['img_name']}", item["img_bytes"])
                zout.writestr(f"{split_name}/labels/{item['lbl_name']}", item["label_txt"].encode("utf-8"))
                for line in item["label_txt"].splitlines():
                    if line.strip():
                        box_counts[split_name][line.split()[0]] += 1

        zout.writestr(
            "data.yaml",
            yaml.safe_dump(
                {
                    "train": "train/images",
                    "val": "valid/images",
                    "test": "test/images",
                    "nc": 2,
                    "names": ["Normal bees", "Pollen bees"],
                },
                sort_keys=False,
            ),
        )

    print("\nMerge & 80/10/10 Split Complete:")
    for s in ("train", "valid", "test"):
        print(f"  {s:5s}: {len(splits[s]):6d} images | boxes: {dict(box_counts[s])}")


if __name__ == "__main__":
    main()