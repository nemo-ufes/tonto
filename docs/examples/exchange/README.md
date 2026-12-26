# Who are the partners to the sale?

Ana owes Bo a bicycle. Bo owes Ana payment. In the
[sale](Sale.state), the delivery commitment and Bo's claim form the
goods pair. The payment commitment and Ana's claim form the price pair.
Both belong to one agreement.

After `npm run build`, run this command from the repository root.

```sh
d=docs/examples/exchange
node packages/language/bin/tonto.js evaluate $d/exchange.tonto $d/Sale.state --axioms=$d/exchange.axioms \
  --query=goods.pairPartners --query=price.pairPartners \
  --query=sale.agreementPartners --query=sale.partners \
  --query=Ana.mediatedBy --query=Bo.mediatedBy
```

```text
goods.pairPartners = {Ana, Bo}
price.pairPartners = {Ana, Bo}
sale.agreementPartners = {Ana, Bo}
sale.partners = {Ana, Bo}
Ana.mediatedBy = {goods, price, sale}
Bo.mediatedBy = {goods, price, sale}
```

The [ontology](exchange.tonto) declares the relations. Its
[axioms](exchange.axioms) define who each pair mediates. Follow the commitment and claim to their bearers and counterparties.
Both paths reach the same two people. The agreement takes the union of
its pairs' partners, so each person counts once.

The command also prints three hints. Each concerns a multiplicity that is
stricter than what the definitions give. For instance, a pair has two
partners, although its four paths could reach up to four people. The
state is checked against the stricter one.

Why does `sale.partners` work too? The complete generalization set
says that every economic relator is a pair or an agreement. Both
specifics redefine `partners` with a computed end. Together they
determine all six general links. Reading the links in reverse gives the
three relators for each person.

## Can we omit the role definition?

Remove just the definition of `AgreementPartner` from a copy of the
axioms. The six answers stay the same. The position links already require Ana
and Bo to be partners. Every partner must be mediated by a pair or
agreement, and both mediations lead back to positions.

Try adding `individual Cy instanceOf AgreementPartner` to the state.
With no position for Cy, no mediation reaches Cy either. The evaluator
reports `multiplicity-violated` on `Cy.mediatedBy`. See the
[argument in both directions](../../structural-entailments.md#who-is-an-agreement-partner).

## Try a different definition of partner

Replace the definition of the role in a copy of the axioms and run the
same queries with that copy.

```tonto
definition: AgreementPartner iff some mediatedBy
```

The six answers stay the same. This definition refers to a relation
that itself requires an AgreementPartner. The evaluator can resolve
the dependency because every contributing path ends at `bearer` or
`counterparty`. Each of these ordinary links independently requires
its value to be a partner. The evaluator follows those paths first,
then computes the mediations over the qualifying people.

Try each change independently. The fourth is to the ontology and the
last to the axioms.

| Change | Expected result |
|---|---|
| Add `mediates(sale, Ana)` inside Sale | The claim agrees. Bo remains a partner. |
| Add `sale.partners = {Ana}` | Exact equality fails. Bo is unexpected. |
| Declare `individual Cy instanceOf Person` and replace Ana with Cy only in payment and paymentClaim | Each pair still has two partners. The agreement has three and exceeds its bound. |
| Change the target of `counterparty` to Person | The path no longer establishes partner membership. The definition cycle remains even in an empty state. |
| Change `agreement.pairs.pairPartners` to `agreement.pairs.partners` | The agreement now reads the general relation that depends on it. The evaluator reports a cycle. |

Finally, add the following declarations inside Sale, keeping the
alternative definition of the role.

```tonto
individual Cy instanceOf Person
individual extra instanceOf Commitment {
    bearer = Cy
    counterparty = Ana
}
```

The evaluator reports two failures. The bearer link requires Cy to be
a partner, yet no pair reaches Cy. The extra commitment also lacks
its required whole. Asserting that Cy is a partner cannot supply the
missing evidence.

See the [acceptance cases](../../instances-extension.md#61-the-partners-to-an-exchange),
[endpoint rule](../../relational-extension.md#831-resolving-an-endpoint-dependency)
and [preview scope](../fleet/README.md#scope-of-the-preview).
