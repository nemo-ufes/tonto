"""Reproduce the OWL instantiation study in ../../owl-instantiation.md."""

import json
import os
from pathlib import Path
from shutil import copyfile
from subprocess import run, PIPE, STDOUT
from tempfile import TemporaryDirectory

EXAMPLES = Path(__file__).resolve().parents[1]
LANGUAGE = EXAMPLES.parents[1] / "packages/language"
CLI = LANGUAGE / "bin/tonto.js"
FIXTURES = LANGUAGE / "test/fixtures"
ROBOT = ["java", "-jar", os.environ["ROBOT_JAR"]] if os.getenv("ROBOT_JAR") else ["robot"]


def tonto(*args):
    result = run(["node", CLI, *args, "--json"], stdout=PIPE, text=True, timeout=30)
    if result.returncode:
        raise RuntimeError(result.stdout)
    return json.loads(result.stdout)


def models(work):
    copyfile(EXAMPLES / "transport/transport.tonto", work / "transport.tonto")
    # The history introduces FormatX at run time. Declare it for publication here.
    source = EXAMPLES / "settlement/examinations.tonto"
    (work / source.name).write_text(source.read_text() +
                                    "\nsubkind FormatX (: ExaminationFormat) specializes Examination\n")
    for name, body in {
        "transit": """import vehicle from <transport.tonto>
subkind Bicycle (: vehicle.VehicleCategory) specializes vehicle.Vehicle
""",
        "life": """kind Person
type AgeGroup
phase Child specializes Person
phase Adult specializes Person
disjoint complete genset age {
    general Person
    categorizer AgeGroup
    specifics Child, Adult
}
@instantiation relation Person [*] -- hasAgeGroup -- [1] AgeGroup
"""
    }.items():
        tonto("new", "ontology", name, work, f"--workspace={work}")
        with (work / f"{name}.tonto").open("a") as f:
            f.write(body)
    tonto("check", work)


def check_closure(work):
    # The same third style distinguishes four readings even without any bicycles.
    tonto("new", "ontology", "bicycles", work, f"--workspace={work}")
    path = work / "bicycles.tonto"
    ontology = path.read_text() + """kind Bicycle
type Style
subkind Road specializes Bicycle
subkind Mountain specializes Bicycle
disjoint complete genset byStyle {
    general Bicycle
    categorizer Style
    specifics Road, Mountain
}
"""
    for bound, violation in [(None, ""), ("1..*", ""), ("1", '"categorizer-enumeration-violated"'),
                             ("explicit", "listed")]:
        model = ontology
        if bound == "explicit":
            model = model.replace("ontology bicycles", "ontology bicycles axioms styles")
            (work / "styles.axioms").write_text(
                "axioms styles of bicycles\n\ninvariant listed: Style.instances = {Mountain, Road}\n")
        elif bound:
            model += f"@instantiation relation Bicycle [*] -- hasStyle -- [{bound}] Style\n"
        path.write_text(model)
        expectation = f"expect violation of {violation}" if violation else "expect: no Touring.instances"
        (work / "Third.state").write_text(
            "state Third of bicycles {\n    subkind Touring (: Style) specializes Bicycle\n"
            f"    {expectation}\n}}\n")
        tonto("check", work)
    print("Four closure cases passed")


def check_history(work):
    # Move withdrawal one step earlier so approval and settled membership never coincide.
    source = EXAMPLES / "settlement/examinations.tonto"
    history = json.loads(source.with_suffix(".json").read_text())
    history["states"][3]["types"]["examinations::FormatX"]["values"]["approved"] = False
    earlier = work / "earlier.json"
    earlier.write_text(json.dumps(history))
    for i, expected in [(2, ["false", "true", "{}"]), (3, ["true", "false", "{}"]),
                        (4, ["true", "false", "{}"])]:
        data = tonto("evaluate", source, earlier, f"--at={i}", f"--axioms={source.with_suffix('.axioms')}",
                     "--query=FormatX(E1)", "--query=ApprovedExaminationFormat(FormatX)",
                     "--query=E1.approvedFormat")
        if data["diagnostics"] or [a["result"] for a in data["answers"]] != expected:
            raise AssertionError(data)
    print("History passed at positions 2, 3 and 4")


def restriction(p, t):
    return f"[ a owl:Restriction ; owl:onProperty {p} ; owl:hasValue {t} ]"


def bridge(p, t):
    return f"{t} owl:equivalentClass {restriction(p, t)} .\n"


def close(h, members):
    return f"{h} owl:equivalentClass [ a owl:Class ; owl:oneOf ( {' '.join(members)} ) ] .\n"


def different(members):
    return f"[] a owl:AllDifferent ; owl:distinctMembers ( {' '.join(members)} ) .\n"


def deny(x, p, y):
    return (f"[] a owl:NegativePropertyAssertion ; owl:sourceIndividual {x} ; "
            f"owl:assertionProperty {p} ; owl:targetIndividual {y} .\n")


def divisions(check, raw):
    # Keep the test oracle independent of the generated class assertions.
    forms = ["divisions:" + name for name in (
        "BrazilianState BrazilianFederalDistrict BrazilianMunicipality ItalianRegion ItalianProvince "
        "ItalianMetropolitanCity ItalianMunicipality USState USFederalDistrict USCounty USMunicipality"
    ).split()]
    levels = ["divisions:RegionalType", "divisions:IntermediateType", "divisions:MunicipalType"]
    form = "divisions:AdministrativeDivision.takesForm"
    level = "divisions:DivisionType.belongsToLevel"
    country = "divisions:AdministrativeDivision.belongsTo"
    city = "divisions:Vitoria"
    sample = f"{city} a {forms[2]} .\n"
    identity = different(forms) + different(levels) + different(["divisions:Brazil", "divisions:Italy", "divisions:UnitedStates"])
    for label, extra in [
        ("form", deny(city, form, forms[2])),
        ("level", deny(forms[2], level, levels[2])),
        ("country", deny(city, country, "divisions:Brazil")),
        ("wrong form", f"{city} {form} divisions:ItalianMunicipality ."),
    ]:
        check("linked " + label, raw + sample + extra, False)
    check("city membership", raw + sample, True)
    check("membership is not transitive", raw + sample +
          f"{city} a [ a owl:Class ; owl:complementOf {levels[2]} ] .", True)
    check("distinct names", raw + identity + sample, True)
    check("possible alias", raw + "divisions:Other a divisions:AdministrativeLevel .", True)
    for label, h, members in [("form", "divisions:DivisionType", forms),
                              ("level", "divisions:AdministrativeLevel", levels)]:
        extra = f"divisions:Other a {h} .\n" + different(members + ["divisions:Other"])
        check("closed " + label, raw + extra, False)
    merge = "divisions:Italy owl:sameAs divisions:Brazil ."
    check("open identity", raw + merge, True)
    check("state identity", raw + identity + merge, False)
    check("cycle still possible", raw + identity + sample +
          f"{city} divisions:AdministrativeDivision.fallsWithin {city} .", True)


def phases(check, raw):
    p = "life:Person.hasAgeGroup"
    pair = ["life:Child", "life:Adult"]
    model = raw + different(pair)
    both = "life:Ana a life:Child, life:Adult .\n"
    check("two phases over time", model + both, True)
    check("closed phase list", raw + "life:Other a life:AgeGroup .\n" + different(pair + ["life:Other"]), False)
    check("child link follows", model + both + deny("life:Ana", p, "life:Child"), False)
    check("unsafe lifetime maximum", model + both + f"{p} a owl:FunctionalProperty .", False)


def transit(check, model):
    # Bicycle is introduced by the importer. Its category and power type belong to transport.
    t = "transit:Bicycle"
    p = "transport:Vehicle.hasType"
    q = "transport:Vehicle.categoryOf"
    sample = "transit:b a transit:Bicycle .\n"
    check("imported endpoints", model + sample, True)
    check("power type includes specialization", model + sample + deny("transit:b", p, t), False)
    check("power type includes base", model + sample + deny("transit:b", p, "transport:Vehicle"), False)
    check("category link follows", model + sample + deny("transit:b", q, t), False)
    check("category via property", model + f"transit:b {q} {t} .\n" +
          "transit:b a [ a owl:Class ; owl:complementOf transit:Bicycle ] .", False)
    extra = "transit:Other a transport:VehicleCategory ; owl:differentFrom transit:Bicycle ."
    check("open extension", model + extra, True)
    check("unsafe closure", model + extra + close("transport:VehicleCategory", [t]), False)


def approval(check, model, snapshot):
    t = "examinations:FormatX"
    p = "examinations:Examination.hasApprovedFormat"
    h = "examinations:ApprovedExaminationFormat"
    x = "examinations:E1"
    unapproved = f"{x} a {t} .\n" + deny(x, p, t)
    approved = f"{t} a {h} .\n"
    check("guard inactive", snapshot + unapproved, True)
    check("snapshot approved", snapshot + approved + f"{x} a {t} .", True)
    check("snapshot link forced", snapshot + approved + unapproved, False)
    check("different times", model + approved + unapproved, True)
    check("link implies membership", model + f"{x} {p} {t} ; a [ a owl:Class ; owl:complementOf {t} ] .", False)
    check("unsafe unconditional link", model + bridge(p, t) + unapproved, False)


def study(work, mode):
    folder = work / mode
    folder.mkdir()
    catalog = folder / "catalog-v001.xml"
    entries = '<uri name="https://example.org/transport" uri="transport.ttl"/>'
    entries += '<uri name="https://example.org/examinations" uri="examinations.ttl"/>'
    if mode == "gufo":
        copyfile(FIXTURES / "gufo-1.0.0.ttl", folder / "gufo-1.0.0.ttl")
        entries += '<uri name="http://purl.org/nemo/gufo#" uri="gufo-1.0.0.ttl"/>'
    catalog.write_text(f'<catalog xmlns="urn:oasis:names:tc:entity:xmlns:xml:catalog">{entries}</catalog>')
    source = folder / "case.ttl"
    count = 0

    def export(path):
        return tonto(mode, path)["turtle"] + "\n"

    def check(label, ttl, expected):
        nonlocal count
        source.write_text(ttl)
        for action, options, output in [
            ("validate-profile", ["--profile", "DL"], "profile.txt"),
            ("reason", ["--reasoner", "hermit"], "reasoned.owl")
        ]:
            result = run([*ROBOT, action, *options, "--catalog", catalog, "--input", source,
                          "--output", folder / output], stdout=PIPE, stderr=STDOUT, text=True, timeout=90)
            if action == "validate-profile":
                if result.returncode:
                    raise AssertionError((label, result.stdout, (folder / output).read_text()))
            elif result.returncode == 0:
                if not expected:
                    raise AssertionError(f"{label} unexpectedly consistent")
            elif expected or "ontology is inconsistent" not in result.stdout.lower():
                raise AssertionError((label, result.stdout))
        count += 1
        print(mode, label, "consistent" if expected else "inconsistent", flush=True)

    divisions(check, export(EXAMPLES / "divisions/divisions.tonto"))
    phases(check, export(work / "life.tonto"))
    # The last closure case names both styles in an invariant, with no property.
    styles = export(work / "bicycles.tonto") + "bicycles:Touring a bicycles:Style .\n"
    check("style alias", styles, True)
    check("explicit closure", styles + different(["bicycles:Road", "bicycles:Mountain", "bicycles:Touring"]), False)
    base = export(work / "transport.tonto")
    if "transit:" in base:
        raise AssertionError("An importing ontology changed its dependency")
    (folder / "transport.ttl").write_text(base)
    transit(check, export(work / "transit.tonto"))
    files = tonto(mode, work / "examinations.tonto", "--snapshot")["files"]
    model, snapshot = [f["content"] + "\n" for f in files if not f["shapes"]]
    (folder / "examinations.ttl").write_text(model)
    approval(check, model, snapshot)
    print(mode, count, "cases passed")


if __name__ == "__main__":
    with TemporaryDirectory() as directory:
        work = Path(directory)
        models(work)
        check_closure(work)
        check_history(work)
        for mode in ("owl", "gufo"):
            study(work, mode)
