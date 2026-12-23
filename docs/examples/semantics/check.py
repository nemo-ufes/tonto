"""Bounded checks for the Tonto design studies. See ../../solver-studies.md."""

import argparse
import json
import subprocess
from itertools import product
from pathlib import Path
from shutil import copyfile
from tempfile import TemporaryDirectory

HERE = Path(__file__).resolve().parent
# Expected extensions, including the empty extension. An empty list means UNSAT.
SALE = {
    "least": [""],
    "raw": ["", "ana", "ana bo", "bo"],
    "oneParty": ["ana", "ana bo"],
    "endpoints": ["ana bo"],
    "bounds": ["ana bo"],
    "threeBounds": ["ana bo", "ana cy", "bo cy"],
    "threeRequired": [],
    "conflict": [],
    "guardMatters": ["ana"],
}


def check(label, actual, expected):
    if actual != expected:
        raise AssertionError(f"{label}: got {actual!r}, expected {expected!r}")


def check_sale(case, answers):
    # Check every tuple. A correct count can hide an incorrect mediation.
    for parties, pairs in answers:
        check(case, pairs, set(product(["goods", "price", "sale"], parties)))
    check(case, sorted(" ".join(sorted(ps)) for ps, _ in answers), SALE[case])


def alloy(jar, folder, path, repeat=1, probes=0):
    output = folder / (path.stem + "-results")
    subprocess.run([
        "java", "-jar", str(jar), "exec", "-q", "-t", "none", "-c", "*",
        "-r", str(repeat), "-o", str(output), str(path)
    ], check=True, timeout=120)
    commands = json.loads((output / "receipt.json").read_text())["commands"]
    check(path.name + " command count", len(commands),
          path.read_text().count(" expect ") + probes)
    for name, command in commands.items():
        # The CLI omits a zero expectation. Generated probes have no expectation.
        expected = command.get("expects", 0)
        if expected in (0, 1):
            check(name, bool(command.get("solution")), bool(expected))
    return {k: v.get("solution", []) for k, v in commands.items()}


def check_styles(jar, folder):
    path = folder / "styles.als"
    runs = [(HERE / path.name).read_text()]
    switches = [(1, 1), (0, 1), (1, 0), (0, 0)]
    for r, c, strong, extra in product(range(4), range(4), range(2), range(2)):
        flags = (*switches[r], *switches[c], strong)
        args = ", ".join("On" if flag else "Off" for flag in flags)
        size = "some" if extra else "no"
        runs.append(f"p{r}{c}{strong}{extra}: run {{ {size} Extra and profiles[{args}] }} for 7 Probe")
    path.write_text("\n".join(runs))
    results = alloy(jar, folder, path, probes=len(runs) - 1)
    # Column order matches the four modifier combinations in language-design.md.
    for strong, expected in enumerate([
        ["ENII", "ESII", "SNSN", "SSSS"],
        ["ENII", "ISII", "NNSN", "INIS"],
    ]):
        rows = []
        for r in range(4):
            row = ""
            for c in range(4):
                closed, extra = [bool(results[f"p{r}{c}{strong}{x}"]) for x in range(2)]
                row += {(True, False): "E", (False, True): "N",
                        (True, True): "S", (False, False): "I"}[closed, extra]
            rows.append(row)
        print("Alloy styles", "pattern" if strong else "bounds", *rows)
        check("style outcomes", rows, expected)


def check_alloy(jar, folder):
    results = alloy(jar, folder, HERE / "partners.als", repeat=0)
    for case in sorted(SALE.keys() - {"least"}):
        answers = []
        for solution in results[case]:
            a = solution["instances"][0]["values"]["Answer$0"]
            parties = {p.split("$")[0].lower() for p, in a["partner"]}
            pairs = {tuple(atom.split("$")[0].lower() for atom in pair)
                     for pair in a["mediates"]}
            answers.append((parties, pairs))
        check_sale(case, answers)
        print("Alloy", case, len(answers))
    check_styles(jar, folder)
    history = alloy(jar, folder, HERE / "history.als")
    print("Alloy history witnesses or counterexamples", *[k for k, v in history.items() if v])


def check_mlt(jar, folder, source):
    # Alloy resolves imports beside the importing model. Leave both originals intact.
    copyfile(source, folder / "mlt_dynamicclassification.als")
    for name in ("dynamic_categorization.als", "partitioners.als"):
        path = folder / name
        copyfile(HERE / name, path)
        results = alloy(jar, folder, path)
        print("MLT", name, {k: bool(v) for k, v in results.items()})


def check_idp():
    import idp_engine as idp

    def expand(names, count, predicates):
        blocks = [(doc.theories | doc.structures)[k] for k in names.split()]
        check(names, idp.model_check(*blocks), "sat" if count else "unsat")
        models = list(idp.Theory(*blocks).expand(max=20, complete=True, timeout_seconds=10))
        check(names, models.pop().strip(), "No more models." if count else "No models.")
        check(names, len(models), count)
        print("IDP", names, count)
        if models:
            # Compare propagation with unanimous truth AND falsity across expansions.
            consequences = list(idp.model_propagate(*blocks, complete=True))
            check(names, consequences.pop().strip(), "No more consequences.")
            forced = {str(a.sentence): str(a.value) for a in consequences}
            for key in models[0]:
                if not key.startswith(predicates):
                    continue
                values = {str(m[key].value) for m in models}
                check(names + " " + key, forced.get(key),
                      values.pop() if len(values) == 1 else None)
        return models

    doc = idp.IDP.from_file(str(HERE / "partners.idp"))
    for blocks, case in [
        ("Equations Sale", "raw"), ("Equations Sale RequireAna", "oneParty"),
        ("Equations Sale Endpoints", "endpoints"), ("Equations Sale Bounds", "bounds"),
        ("Equations MissingBo Endpoints", "conflict"),
        ("Inductive Sale", "least"), ("Inductive Sale Endpoints", "conflict"),
        ("Inductive MissingBo Endpoints", "conflict"),
        ("Factored Sale Endpoints", "endpoints"), ("Factored MissingBo Endpoints", "conflict"),
        ("Factored Sale", "endpoints"),
    ]:
        answers = []
        for m in expand(blocks, len(SALE[case]), ("partner(", "mediates(")):
            parties = {p for p in ("ana", "bo") if str(m[f"partner({p})"].value) == "true"}
            pairs = {(r, p) for r in ("goods", "price", "sale") for p in ("ana", "bo")
                     if str(m[f"mediates({r}, {p})"].value) == "true"}
            answers.append((parties, pairs))
        check_sale(case, answers)

    doc = idp.IDP.from_file(str(HERE / "identity.idp"))
    for blocks, expected in [
        ("Neither", []), ("Registry", ["corporation"]), ("Either", ["cooperative", "corporation"]),
        ("Either Named", ["corporation"]), ("Either Both", []),
    ]:
        models = expand("Identity Graph " + blocks, len(expected), "kindOfAcme(")
        kinds = [k for m in models for k in ("corporation", "cooperative", "unrelated")
                 if str(m[f"kindOfAcme({k})"].value) == "true"]
        check(blocks, sorted(kinds), expected)

    doc = idp.IDP.from_file(str(HERE / "fleet.idp"))
    for blocks, expected in [
        ("", ["", "l1 ana", "l1 bo", "l2 ana", "l2 bo"]),
        ("Claim", ["l1 ana", "l2 ana"]), ("Tuple", ["l1 ana", "l2 ana"]),
        ("Closed", [""]), ("Closed Claim", []), ("Closed Tuple", []),
        ("Witness Claim", ["l1 ana"]), ("Other Claim", []), ("Duplicate", []),
    ]:
        models = expand(("Fleet " + blocks).strip(), len(expected), ("borrower(", "borrows(", "active("))
        found = []
        for m in models:
            links = [f"{l} {p}" for l in ("l1", "l2") for p in ("ana", "bo")
                     if str(m[f"borrowerOf({l}, {p})"].value) == "true"]
            found.append(" ".join(links))
            for p in ("ana", "bo"):
                for key in (f"borrower({p})", f"borrows({p}, bike17)"):
                    check(key, str(m[key].value) == "true", any(link.endswith(p) for link in links))
        check(blocks, sorted(found), expected)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--alloy", type=Path, metavar="JAR")
    parser.add_argument("--mlt", type=Path, metavar="FILE",
                        help="also check against the original mlt_dynamicclassification.als")
    parser.add_argument("--idp", action="store_true")
    args = parser.parse_args()
    if args.mlt and not args.alloy:
        parser.error("--mlt requires --alloy JAR")
    if not (args.idp or args.alloy):
        parser.error("select --idp, --alloy JAR, or both")
    if args.alloy:
        with TemporaryDirectory() as tmp:
            check_alloy(args.alloy, Path(tmp))
            if args.mlt:
                check_mlt(args.alloy, Path(tmp), args.mlt)
    if args.idp:
        check_idp()
