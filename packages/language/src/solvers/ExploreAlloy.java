import edu.mit.csail.sdg.alloy4.A4Reporter;
import edu.mit.csail.sdg.parser.CompUtil;
import edu.mit.csail.sdg.translator.A4Options;
import edu.mit.csail.sdg.translator.A4Solution;
import edu.mit.csail.sdg.translator.A4TupleSet;
import edu.mit.csail.sdg.translator.TranslateAlloyToKodkod;
import java.io.BufferedReader;
import java.io.InputStreamReader;

/** One solver and its enumeration cursor for the lifetime of an exploration. */
class ExploreAlloy {
    public static void main(String[] args) {
        try (var input = new BufferedReader(new InputStreamReader(System.in))) {
            var world = CompUtil.parseEverything_fromFile(A4Reporter.NOP, null, args[0]);
            var command = world.getAllCommands().get(0);
            var options = new A4Options();
            options.solver = A4Options.SatSolver.SAT4J;
            options.noOverflow = true;
            A4Solution solution = null;
            while (input.readLine() != null) {
                solution = solution == null
                    ? TranslateAlloyToKodkod.execute_command(A4Reporter.NOP, world.getAllReachableSigs(), command, options)
                    : solution.next();
                if (!solution.satisfiable()) {
                    System.out.println("end");
                    return;
                }
                for (var sig : world.getAllReachableSigs()) {
                    if (!sig.label.startsWith("this/")) continue;
                    write("sig", sig.label.substring(5), solution.eval(sig));
                    for (var field : sig.getFields()) write("field", field.label, solution.eval(field));
                }
                System.out.println("model");
                System.out.flush();
            }
        } catch (Exception error) {
            System.out.println("error\t" + error.toString().replaceAll("\\s+", " "));
        }
    }

    private static void write(String kind, String name, A4TupleSet values) {
        for (var tuple : values) {
            var line = new StringBuilder(kind).append('\t').append(name);
            for (int i = 0; i < tuple.arity(); i++) line.append('\t').append(tuple.atom(i));
            System.out.println(line);
        }
    }
}
