// A fixed domain of identities. Each classifier is itself an entity.
abstract sig Entity { var iof: set Entity }
one sig Mary, Person, Graduate, G1, Graduation, Exam1, Examination, FormatX, ExaminationFormat extends Entity {}
one sig Record { var graduatedIn, frozen: Entity -> Entity }
enum Phase { Running, Completed, Deceased, Retired }
one sig Clock { var phase: one Phase }

fact Trace {
  Clock.phase = Running
  always {
    Clock.phase = Running implies Clock.phase' = Completed
    Clock.phase = Completed implies Clock.phase' = Deceased
    Clock.phase = Deceased implies Clock.phase' = Retired
    Clock.phase = Retired implies Clock.phase' = Retired
  }
}

fun presentPeople: set Entity { iof.Person }
fun formats: set Entity { iof.ExaminationFormat }
fun currentPairs: Entity -> Entity { (iof.Examination <: iof) :> formats }
fun graduated: set Entity { presentPeople & (Record.graduatedIn).G1 }

fact History {
  always {
    // The graduation and examination settle at the same step.
    Clock.phase = Running implies no Record.graduatedIn else Record.graduatedIn = Mary -> G1
    iof = G1 -> Graduation + Exam1 -> (Examination + FormatX)
        + (Clock.phase in Running + Completed => Mary -> Person else none -> none)
        + (Clock.phase = Completed => Mary -> Graduate else none -> none)
        + (Clock.phase = Retired => none -> none else FormatX -> ExaminationFormat)
    // Alternative under test. Use the actual projection at settlement,
    // then retain it as evidence rather than rejoining to current formats.
    Clock.phase = Running implies no Record.frozen
    Clock.phase = Completed implies Record.frozen = currentPairs
    Clock.phase != Running implies Record.frozen' = Record.frozen
  }
}

traceExists: run {} for 4 steps expect 1
assert RoleMatches { always (iof.Graduate = graduated) }
check RoleMatches for 4 steps expect 0
// A deliberately false assertion. Find the instant where current typing fails.
assert CurrentParticipant { always (Record.graduatedIn in presentPeople -> (iof.Graduation)) }
check CurrentParticipant for 4 steps expect 1
// Class membership persists, but the target restriction loses the pair.
lostFormat: run {
  eventually (FormatX in Exam1.iof and no Exam1.currentPairs)
} for 4 steps expect 1
mandatoryCurrent: run {
  always (Clock.phase != Running implies one Exam1.currentPairs)
} for 4 steps expect 0
// Candidate reading only. Freeze the association at completion.
retained: run {
  always (Clock.phase != Running implies one Exam1.(Record.frozen))
  eventually (no formats and some Exam1.(Record.frozen))
} for 4 steps expect 1
