"""Run the proof experiments in ../../cvc5.md. No production solver changes."""
import argparse
import json
from os import environ
from pathlib import Path
from subprocess import PIPE, run
from tempfile import TemporaryDirectory
from time import perf_counter

import cvc5

HERE = Path(__file__).resolve().parent
EXAMPLES = HERE.parent
CLI = EXAMPLES.parents[1] / 'packages/language/bin/tonto.js'


def smt(case, milliseconds):
    options = ['(set-logic ALL)', f'(set-option :tlimit-per {milliseconds})',
               '(set-option :produce-models true)', '(set-option :produce-unsat-cores true)']
    if case.get('finite'):
        options.append('(set-option :finite-model-find true)')
    if case.get('enumerate'):
        options.append('(set-option :enum-inst true)')
    assertions = [f'(assert (! {term} :named {label}))' for label, term in case['assumptions'].items()]
    return '\n'.join([*options, case['declarations'], *assertions, '(check-sat)', ''])


def state_from_model(ontology, model):
    # Reify just the witnesses needed for the false query. A completion
    # chosen here is provisional until Tonto accepts it and refutes the query.
    if ontology == 'transport':
        if model['Vehicle'] == model['extra']:
            raise AssertionError('The extra type coincides with Vehicle')
        # The power type alone supplies no identity for a new state type.
        return 'state Extra of transport {\n    subkind ExtraVehicle (: VehicleCategory) specializes Vehicle\n}\n'
    if ontology != 'divisions':
        raise ValueError(ontology)
    edges = [t.getTupleValue() for t in model['parentPairs'].getSetValue()]
    # The two ancestors of x must form the Italian path. Follow the actual
    # edges because w0 and w1 need not be returned in distance order.
    path = [model['x']]
    for _ in range(2):
        parent, = [b for a, b in edges if a == path[-1]]
        path.append(parent)
    if len(set(path)) != 3 or set(path[1:]) != {model['w0'], model['w1']}:
        raise AssertionError('No three-node witness')
    forms = ['ItalianMunicipality', 'ItalianProvince', 'ItalianRegion']
    names = dict(zip(path, ['Commune', 'Province', 'Region']))
    lines = [f'    individual {names[x]}: {t}' for x, t in zip(path, forms)]
    lines += [f'    {names[x]}.parent = {names[y]}' for x, y in zip(path, path[1:])]
    return 'state TwoAncestors of divisions {\n' + '\n'.join(lines) + '\n}\n'


def solve(case, text):
    tm = cvc5.TermManager()
    solver = cvc5.Solver(tm)
    parser = cvc5.InputParser(solver)
    parser.setStringInput(cvc5.InputLanguage.SMT_LIB_2_6, text, case['name'])
    symbols = parser.getSymbolManager()
    while True:
        command = parser.nextCommand()
        if command.isNull():
            raise ValueError('Missing check-sat')
        if command.getCommandName() == 'check-sat':
            break
        error = command.invoke(solver, symbols)
        if error.strip():
            raise RuntimeError(error)
    start = perf_counter()
    result = solver.checkSat()
    elapsed = (perf_counter() - start) * 1000
    data = {'case': case['name'], 'result': str(result), 'ms': round(elapsed, 1)}
    if result.isUnsat():
        labels = symbols.getNamedTerms()
        # define-fun also appears in the API core. Only named assumptions
        # are displayed, relative to the definitions in the saved problem.
        data['core'] = sorted(labels[t] for t in solver.getUnsatCore() if t in labels)
        if 'goal' not in data['core']:
            raise AssertionError(f"Core omits the goal in {case['name']}")
    if result.isSat():
        model = {str(v): solver.getValue(v) for v in symbols.getDeclaredTerms()}
        data['model'] = {key: str(value) for key, value in model.items()}
        if 'replay' in case:
            data['state'] = state_from_model(case['replay'], model)
    return data


def peers(text, milliseconds):
    """Use identical declarations and assertions on the common first-order fragment."""
    shared = '\n'.join(s for s in text.splitlines() if not s.startswith('(set-option')) + '\n'
    seconds = (milliseconds + 999) // 1000
    commands = {
        'Vampire': [environ.get('VAMPIRE', 'vampire'), '--input_syntax', 'smtlib2',
                    '--time_limit', f'{seconds}s', '--proof', 'off'],
        'Z3': [environ.get('Z3', 'z3'), '-in', f'-t:{milliseconds}']
    }
    answers = {}
    for engine, cmd in commands.items():
        process = run(cmd, input=shared, text=True, capture_output=True, timeout=seconds + 10)
        if engine == 'Vampire':
            statuses = {'Unsatisfiable': 'unsat', 'Satisfiable': 'sat', 'Timeout': 'unknown',
                        'GaveUp': 'unknown'}
            result = next((statuses.get(line.split()[3]) for line in process.stdout.splitlines()
                           if line.startswith('% SZS status ')), None)
            if result is None and '% Termination reason: Time limit' in process.stdout:
                result = 'unknown'
        else:
            result = process.stdout.strip()
        if result not in ('sat', 'unsat', 'unknown'):
            raise RuntimeError((cmd, process.stdout, process.stderr))
        answers[engine] = result
    return answers


def tonto(*args):
    process = run(['node', CLI, *args, '--json'], capture_output=True, text=True, timeout=120)
    # An undecided proof or a refutation can give exit code 1.
    if process.returncode not in (0, 1):
        raise RuntimeError(process.stderr or process.stdout)
    result = json.loads(process.stdout)
    if result.get('diagnostics'):
        raise AssertionError(result['diagnostics'])
    return result


def replay(inputs, ontology, state, query):
    source = inputs[ontology]
    with TemporaryDirectory() as tmp:
        file = Path(tmp) / 'candidate.state'
        file.write_text(state)
        result = tonto('evaluate', EXAMPLES / source['file'], file, '--query=' + query)
        if result['answers'] != [{'query': query, 'result': 'false'}]:
            raise AssertionError(result)
    return query


def compare(inputs, seconds, out):
    for name, source in inputs.items():
        result = tonto('prove', EXAMPLES / source['file'], f'--time={seconds}',
                       *('--query=' + query for query in source['queries']))
        if out:
            (out / (name + '-tonto.json')).write_text(json.dumps(result, indent=2) + '\n')
        ontology, = result['ontologies']
        if ontology['consistency'] != 'consistent' or not ontology['states']['used']:
            raise AssertionError(f'No admissible state for {name}')
        for claim in ontology['claims']:
            print(name, claim['name'], claim['verdict'], claim.get('milliseconds', '-'), 'ms',
                  '(saved state)' if claim.get('saved') else '', flush=True)


def main():
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument('--out', type=Path, help='save SMT-LIB, cores, models and replayed states')
    args.add_argument('--milliseconds', type=int, default=3000, help='cvc5 time per check')
    args.add_argument('--compare', type=int, metavar='SECONDS', help='also run tonto prove with this time per claim')
    args.add_argument('--peers', action='store_true', help='run the common first-order problems in Vampire and Z3')
    opts = args.parse_args()
    if opts.milliseconds < 1 or (opts.compare is not None and opts.compare < 1):
        args.error('Time limits must be positive')
    if opts.out:
        opts.out.mkdir(exist_ok=True, parents=True)
    suite = json.loads(run(['node', HERE / 'cvc5.mjs'], check=True, stdout=PIPE, text=True).stdout)
    print('cvc5', cvc5.__version__)
    failed = []
    for case in suite['cases']:
        text = smt(case, opts.milliseconds)
        name = case['name']
        if opts.out:
            (opts.out / (name + '.smt2')).write_text(text)
        data = solve(case, text)
        if opts.peers and case.get('peers'):
            data['peers'] = peers(text, opts.milliseconds)
            decided = {data['result'], *data['peers'].values()} & {'sat', 'unsat'}
            if len(decided) > 1:
                failed.append((name, 'disagreement', data))
        if case['expected'] != 'probe' and data['result'] != case['expected']:
            failed.append((name, case['expected'], data['result']))
        if case['expected'] == 'probe' and data['result'] == 'sat' and name != 'top_direct':
            failed.append((name, 'incompatible with the alternative proof', data))
        if 'state' in data:
            data['refuted'] = replay(suite['inputs'], case['replay'], data['state'], case['query'])
            if opts.out:
                (opts.out / (name + '.state')).write_text(data['state'])
        print({k: v for k, v in data.items() if k not in ('model', 'state')}, flush=True)
        if opts.out:
            (opts.out / (name + '.json')).write_text(json.dumps(data, indent=2) + '\n')
    if opts.compare:
        compare(suite['inputs'], opts.compare, opts.out)
    if failed:
        raise AssertionError(failed)
    print(len(suite['cases']), 'cases checked, including',
          sum(case['expected'] == 'probe' for case in suite['cases']), 'exploratory runs')


if __name__ == '__main__':
    main()
