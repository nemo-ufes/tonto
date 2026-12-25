import edu.mit.csail.sdg.alloy4.A4Reporter;
import edu.mit.csail.sdg.alloy4.ErrorWarning;
import edu.mit.csail.sdg.ast.Command;
import edu.mit.csail.sdg.ast.Func;
import edu.mit.csail.sdg.parser.CompModule;
import edu.mit.csail.sdg.parser.CompUtil;
import edu.mit.csail.sdg.translator.A4Options;
import edu.mit.csail.sdg.translator.A4Solution;
import edu.mit.csail.sdg.translator.A4Tuple;
import edu.mit.csail.sdg.translator.A4TupleSet;
import edu.mit.csail.sdg.translator.TranslateAlloyToKodkod;
import java.io.File;
import java.util.ArrayList;
import java.util.List;
import java.util.stream.Stream;

/**
 * Executes the commands of Alloy models as the Alloy Analyzer does, without its window. Each line of the output has the file, a
 * command and SAT or UNSAT, or an answer and its atoms, or a warning, with tabs between them. The JAR of Alloy 6.1 has no
 * command line of its own. Run it with: java -cp org.alloytools.alloy.dist.jar Execute.java model.als ...
 */
public class Execute {
    public static void main(String[] files) {
        Stream.of(files).parallel().map(Execute::execute).forEachOrdered(System.out::print);
    }

    private static String execute(String file) {
        StringBuilder out = new StringBuilder();
        String name = new File(file).getName();
        A4Reporter reporter = new A4Reporter() {
            @Override
            public void warning(ErrorWarning warning) {
                synchronized (out) {
                    append(out, name, "warning", warning.pos.y + ":" + warning.pos.x + " " + warning.msg);
                }
            }
        };
        try {
            CompModule world = CompUtil.parseEverything_fromFile(reporter, null, file);
            A4Options options = new A4Options();
            options.solver = A4Options.SatSolver.SAT4J;
            // The window does this too, so that no result depends on a number that wraps around.
            options.noOverflow = true;
            boolean holds = false;
            for (Command command : world.getAllCommands()) {
                // What holds together holds one by one.
                if (holds && command.check) continue;
                A4Solution solution = TranslateAlloyToKodkod.execute_command(reporter, world.getAllReachableSigs(), command, options);
                append(out, name, command.label, solution.satisfiable() ? "SAT" : "UNSAT");
                if (command.check) holds = !solution.satisfiable() && command.label.startsWith("everything_holds");
                if (command.check || !solution.satisfiable()) continue;
                for (Func function : world.getAllFunc()) {
                    if (function.count() > 0 || !function.label.startsWith("this/answer_")) continue;
                    List<String> atoms = new ArrayList<>();
                    for (A4Tuple tuple : (A4TupleSet) solution.eval(function.call())) atoms.add(tuple.atom(0).replaceAll("\\$0$", ""));
                    append(out, name, function.label.substring(5), String.join(" ", atoms));
                }
            }
        } catch (Exception error) {
            append(out, name, "error", String.valueOf(error));
        }
        return out.toString();
    }

    private static void append(StringBuilder out, String file, String label, String text) {
        out.append(file).append('\t').append(label).append('\t').append(text.replaceAll("\\s+", " ")).append('\n');
    }
}
