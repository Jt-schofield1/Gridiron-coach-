"""
Licence vetting for training data, and the licence manifest + ATTRIBUTION file shipped with a model.

Owner's rule (James): public-domain US-government media plus CC BY 4.0 Roboflow Universe sets,
legal film only. A set or file is refused when:
  - its licence is not CC BY 4.0, CC0 or public domain (no NC, ND, SA, "other", unknown);
  - it is clearly ripped broadcast/TV, NFL/NCAA league film (All-22, Game Pass), a video game, or
    other teams' Hudl/YouTube footage, as far as its name, description or credit shows;
  - for US-government files: the credit says "courtesy" (not a government work) or names a network.
Every decision and its reasons are recorded in the manifest, accepted or not.
"""
from __future__ import annotations

import json
import re
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any

CC_BY_4_URL = "https://creativecommons.org/licenses/by/4.0/"

# Words that mean the footage almost certainly belongs to a broadcaster, a league or another team.
NCAA_FLAG_TEXT = "NCAA/college broadcast"
RED_FLAGS: dict[str, str] = {
    r"\bnfl\b|\bnfl[_-]": "NFL footage (league-owned broadcast / All-22 film)",
    r"all[\s_-]?22": "All-22 coaches film (league-owned)",
    r"game[\s_-]?pass": "NFL Game Pass (league-owned)",
    r"broadcast": "broadcast footage",
    r"\btv\b|television|telecast": "TV footage",
    r"\bespn\b|\bfox\s?sports\b|\bcbs\b|\bnbc\b|\babc\s?sports\b|tv\s?network": "network broadcast",
    r"hudl": "Hudl footage (belongs to the teams that filmed it)",
    r"youtube|\byt\b": "YouTube footage (uploader's copyright)",
    r"highlight": "highlight reels (usually broadcast clips)",
    r"\bncaa\b|college\s?football\s?playoff|\bcfb\b": NCAA_FLAG_TEXT,
    r"super\s?bowl": "Super Bowl broadcast",
    r"madden|\bfifa\b|video\s?game|gameplay": "video game footage (publisher's copyright)",
    r"screenshot|screen\s?cap|screengrab": "screen captures",
    r"goal\s?keeper|\bgk\b|_gk\b|soccer|premier\s?league|bundesliga|la\s?liga|\buefa\b|goal[\s_-]?net": "association football (soccer), not American football; usually broadcast",
}
# A photo or video a US-government employee took at a service-academy game is a government work
# even though the game is an NCAA game: only the NCAA *broadcast* flag is waived for PD-USGov media.
GOV_WAIVED = {NCAA_FLAG_TEXT}
# Class names that say "this set is about American-football people" (after lower-casing).
PERSON_CLASS = re.compile(r"player|ref|official|umpire|whitehat|person|people|qb|quarterback|lineman|^ol$|^dl$|^lb$|^db$|^wr$|^rb$|^te$|^c$|^s$|"
                          r"center|skill|offen[cs]e|ofense|defen[cs]e|^\d{1,2}$|team")
FOOTBALL_WORDS = re.compile(r"football|gridiron|nfl|ncaa|high[\s_-]?school|varsity|player")
COURTESY = re.compile(r"courtesy|\(c\)|©|all rights reserved", re.I)
NETWORKS = re.compile(r"\b(espn|fox sports|cbs|nbc|abc sports|nfl films|nfl network|getty|associated press|\bap\b|reuters|usa today)\b", re.I)


def classify_licence(text: str | None) -> str | None:
    """'cc-by-4.0' | 'public-domain' | None (refused) for a licence string as Roboflow/Commons report it."""
    t = (text or "").strip().lower()
    if not t:
        return None
    if re.search(r"\b(nc|nd|sa)\b|non-?commercial|no-?deriv|share-?alike|sharealike", t):
        return None
    if re.search(r"public\s*domain|\bpd\b|cc0|cc-zero|pdm", t):
        return "public-domain"
    if re.search(r"cc[\s-]*by[\s-]*4(\.0)?\b|creative commons attribution 4\.0", t):
        return "cc-by-4.0"
    return None


def red_flags(*texts: str | None, waive: set[str] = frozenset()) -> list[str]:
    blob = " ".join(t for t in texts if t).lower()
    return [reason for pat, reason in RED_FLAGS.items() if reason not in waive and re.search(pat, blob)]


def relevance_problems(project: str, meta: dict[str, Any]) -> list[str]:
    """
    Why a licence-clean Universe set is still not American-football player data: off-topic search hits
    (cockroaches, highways), class lists that are Roboflow README text (re-uploads whose classes were
    mangled, so boxes can't be mapped), or sets where people are a minority of the boxes.
    """
    classes = {str(k): int(v or 0) for k, v in (meta.get("classes") or {}).items()}
    out = []
    if any(len(k) > 40 or "roboflow" in k.lower() or k.startswith("===") for k in classes):
        out.append("class names are Roboflow README text (mangled re-upload): boxes cannot be mapped to people")
        return out
    text = " ".join([project, str(meta.get("name") or ""), *classes])
    if not FOOTBALL_WORDS.search(text.lower()):
        out.append("off-topic: nothing in the name or classes says football players")
    total = sum(classes.values())
    people = sum(v for k, v in classes.items() if PERSON_CLASS.search(k.lower().strip()) and "ball" not in k.lower())
    if total and people / total < 0.5:
        out.append(f"people are {people}/{total} of the labelled boxes: not a player-detection set")
    if not total:
        out.append("no labelled boxes listed")
    return out


@dataclass
class Decision:
    source: str  # roboflow | commons | dvids
    id: str  # workspace/project, File:title, dvids id
    accepted: bool
    licence: str | None
    reasons: list[str] = field(default_factory=list)
    title: str | None = None
    author: str | None = None
    url: str | None = None
    images: int | None = None
    used_for: str | None = None  # train | heldout-eval | none
    extra: dict[str, Any] = field(default_factory=dict)


# Hand decisions after looking at sample frames (the THUMB lines roboflow_ccby.py prints in the
# workflow log). Text checks alone missed most broadcast sets, so a set that passes them is only
# "pending review" until it is listed here. Overrides the text checks, never the licence check.
REVIEWED = "2026-12-02, finetune.yml run samples"
MANUAL: dict[str, tuple[bool, str]] = {
    "fh-technikum-wien-m15r2/american-football-player-detection": (
        False, "held-out eval set (nfl-amfb); its frames are also NFL All-22 film, so it is never trained on"),
    "bronkscottema/football-players-zm06l": (
        False, "frames are NFL TV broadcast (team logos, down-and-distance graphics, a social-media watermark): ripped broadcast"),
    "americanfootballcv/american_football_detector": (
        False, "frames are NFL broadcasts with CBS Sports / FOX NFL score bugs: ripped broadcast"),
    "football-player-identification/football-player-detection-jdtdh": (
        False, "college broadcast frames (Big 12 field logos, a video player's control bar): ripped broadcast"),
    "university-of-michigan-28vnm/sportslocationtracking_players": (
        False, "NFL on CBS broadcast graphics in every sample: ripped broadcast"),
    "max-schneider-t7ycs/player-detection-e9ek8": (False, "video game screenshots (first-person shooter), not football"),
    "myworkspace-dtna9/football-players-xjtd7": (False, "Premier League soccer broadcast"),
    "dan-fzhxf/football-players-detection-gjtpl": (False, "soccer broadcast (Bundesliga scouting feed)"),
    "football-tkegx/football1-udxft": (False, "soccer broadcast (Bundesliga scouting feed)"),
    "checkboxllm/american-football-wo4dt": (
        False, "club/high-school games from an elevated sideline camera, but one sample shows a video player's control bar: "
               "screen captures of streamed video whose owner we cannot identify"),
    "jonathan-kerbelis-h8vqg/high-school-football-yyjqo": (
        True, "high-school press-box/sideline game film (day and night) with no broadcast, network, Hudl or YouTube marks; "
              "one sample has a scoreboard-camera inset, as in a school's own game film. Accepted on the uploader's CC BY grant; "
              "flip to False if its origin turns out to be another team's film"),
}

# Held-out for evaluation only: never trained on, whatever the licence.
HELDOUT_PROJECTS = {"fh-technikum-wien-m15r2/american-football-player-detection"}


def vet_roboflow(project: str, meta: dict[str, Any]) -> Decision:
    """
    Decide one Roboflow Universe project from its API record. meta keys used: license, name,
    annotation (description), type, images, classes, workspace name.
    """
    lic_raw = str(meta.get("license") or "")
    lic = classify_licence(lic_raw)
    d = Decision("roboflow", project, False, lic, title=meta.get("name"), author=meta.get("workspace_name") or project.split("/")[0],
                 url=f"https://universe.roboflow.com/{project}", images=meta.get("images"))
    if lic != "cc-by-4.0" and lic != "public-domain":
        d.reasons.append(f"licence {lic_raw!r} is not CC BY 4.0 / public domain")
        d.used_for = "none"
        return d
    if project in HELDOUT_PROJECTS:
        d.reasons.append("held-out evaluation set: never trained on")
        d.used_for = "heldout-eval"
        return d
    if str(meta.get("type") or "object-detection") not in ("object-detection", ""):
        d.reasons.append(f"project type {meta.get('type')!r} is not object detection")
        d.used_for = "none"
        return d
    flags = red_flags(project, meta.get("name"), meta.get("annotation"), meta.get("description"), " ".join(meta.get("classes") or {}))
    flags += relevance_problems(project, meta)
    if project in MANUAL:
        ok, why = MANUAL[project]
        d.accepted = ok
        d.reasons.append(f"manual review: {why}")
        if flags:
            d.reasons.append("automatic flags: " + "; ".join(flags))
    elif flags:
        d.reasons.extend(flags)
    else:
        d.used_for = "pending-review"
        d.reasons.append("licence verified via the Roboflow API and the text checks pass, but nobody has looked at its frames yet: "
                         "check the THUMB samples in the workflow log and add it to licences.MANUAL")
        return d
    d.used_for = "train" if d.accepted else "none"
    return d


def _strip_html(s: str | None) -> str:
    return re.sub(r"<[^>]+>", "", s or "").strip()


def vet_commons(title: str, ext: dict[str, Any], heldout_titles: set[str] = frozenset()) -> Decision:
    """
    Decide one Wikimedia Commons file from its imageinfo extmetadata. Accept only US-government
    public-domain works: LicenseShortName says public domain AND the licence template or the
    categories are PD-USGov*, with no "courtesy"/network credit.
    """
    v = lambda k: _strip_html((ext.get(k) or {}).get("value") if isinstance(ext.get(k), dict) else ext.get(k))  # noqa: E731
    short, template, cats = v("LicenseShortName"), v("License").lower(), v("Categories").lower()
    credit, artist, desc = v("Credit"), v("Artist"), v("ImageDescription")
    d = Decision("commons", f"File:{title}", False, classify_licence(short), title=title, author=artist or None,
                 url=f"https://commons.wikimedia.org/wiki/File:{title.replace(' ', '_')}",
                 extra={"licence_template": template, "credit": credit[:200]})
    if title in heldout_titles:
        d.reasons.append("held-out evaluation photo (scripts/detector/commons-pd.json)")
        d.used_for = "heldout-eval"
        return d
    if d.licence != "public-domain":
        d.reasons.append(f"LicenseShortName {short!r} is not public domain")
    usgov = template.startswith("pd-usgov") or "pd-usgov" in cats or "pd us " in cats or "pd-us-gov" in cats
    if not usgov:
        d.reasons.append(f"not marked as a US-government work (licence template {template!r})")
    if COURTESY.search(credit) or COURTESY.search(artist):
        d.reasons.append("credit says courtesy / rights reserved: not a government work")
    if NETWORKS.search(credit) or NETWORKS.search(artist):
        d.reasons.append("credit names a network or news agency")
    flags = red_flags(title, desc, waive=GOV_WAIVED)
    if flags:
        d.reasons.extend(flags)
    d.accepted = not d.reasons
    if d.accepted:
        d.reasons.append(f"US-government public-domain work ({template}), licence read per file from extmetadata")
    d.used_for = "train" if d.accepted else "none"
    return d


def vet_dvids(asset: dict[str, Any]) -> Decision:
    """DVIDS assets are US-government works unless credited as courtesy or to a network."""
    credit = " ".join(str(asset.get(k) or "") for k in ("credit", "credits", "author", "unit_name", "branch"))
    title, desc = str(asset.get("title") or ""), str(asset.get("description") or "")
    d = Decision("dvids", str(asset.get("id")), False, "public-domain", title=title, author=str(asset.get("credit") or asset.get("unit_name") or "") or None,
                 url=asset.get("url"))
    if COURTESY.search(credit) or re.search(r"courtesy", desc, re.I):
        d.reasons.append("courtesy credit: not a government work")
    if NETWORKS.search(credit):
        d.reasons.append("credit names a network or news agency")
    d.reasons.extend(red_flags(title, desc, waive=GOV_WAIVED))
    d.accepted = not d.reasons
    if d.accepted:
        d.reasons.append("DVIDS US-government work, no courtesy/network credit")
    d.used_for = "train" if d.accepted else "none"
    return d


def write_manifest(decisions: list[Decision], path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    acc = [d for d in decisions if d.accepted]
    out = {"accepted": len(acc), "refused": len(decisions) - len(acc), "decisions": [asdict(d) for d in decisions]}
    path.write_text(json.dumps(out, indent=1))


def merge_manifests(paths: list[Path]) -> list[Decision]:
    out = []
    for p in paths:
        if Path(p).exists():
            for d in json.loads(Path(p).read_text())["decisions"]:
                out.append(Decision(**d))
    return out


def attribution_markdown(decisions: list[Decision]) -> str:
    """ATTRIBUTION.md text: every accepted CC BY set credited (TASL), PD sources listed for the record."""
    ccby = [d for d in decisions if d.accepted and d.licence == "cc-by-4.0"]
    pd = [d for d in decisions if d.accepted and d.licence == "public-domain"]
    lines = [
        "# Training data attribution",
        "",
        "This detector is RF-DETR (Apache-2.0, Roboflow) fine-tuned on the data below. The weights are",
        "a derivative of these datasets; the CC BY 4.0 sets require this credit to travel with them.",
        "",
        "## CC BY 4.0 datasets",
        "",
    ]
    if not ccby:
        lines.append("None used in this build.")
    for d in sorted(ccby, key=lambda d: d.id):
        n = f", {d.images} images" if d.images else ""
        lines.append(f"- \"{d.title or d.id}\" by {d.author or d.id.split('/')[0]} ({d.url}){n}. Licensed under CC BY 4.0 ({CC_BY_4_URL}).")
    lines += [
        "",
        "Changes made: all person classes (players, officials) relabelled to one `player` class; balls and",
        "non-person classes dropped; near-duplicate images and anything matching the held-out evaluation",
        "images removed; images resized and augmented (downscaled mosaics, flips, brightness, motion blur) for training.",
        "",
        "## Public-domain sources (US-government works; no attribution required, listed for provenance)",
        "",
        f"{len(pd)} files." if pd else "None used in this build.",
    ]
    by_src: dict[str, int] = {}
    for d in pd:
        by_src[d.source] = by_src.get(d.source, 0) + 1
    for s, n in sorted(by_src.items()):
        lines.append(f"- {s}: {n} files (full list in licence-manifest.json)")
    lines += ["", "No broadcast, league (NFL/NCAA), Hudl or YouTube footage was knowingly used; see licence-manifest.json for each decision.", ""]
    return "\n".join(lines)


def write_attribution(decisions: list[Decision], path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(attribution_markdown(decisions))
