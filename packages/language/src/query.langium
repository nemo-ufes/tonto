grammar TontoQuery

import "./grammar/expressions";

/** One expression, as `tonto evaluate --query` takes it. */
interface Query {
    expression: Expression
}

entry Query returns Query:
    expression=Expression
;
