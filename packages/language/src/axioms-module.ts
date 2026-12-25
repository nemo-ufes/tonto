import { createDefaultCoreModule, createDefaultSharedCoreModule, DefaultValueConverter, EmptyFileSystem, inject,
    type CstNode, type GrammarAST, type LangiumCoreServices, type LangiumGeneratedCoreServices, type Module, type ValueType } from 'langium';
import { TontoAxiomsGeneratedModule, TontoAxiomsGeneratedSharedModule, TontoQueryGeneratedModule, TontoStateGeneratedModule } from './generated-axioms/module.js';
import { AxiomTokenBuilder } from './parser/axiom-token-builder.js';
import { AxiomParserErrorMessageProvider } from './parser/parser-error-messages.js';

/** A string has no escapes, so a backslash in it stands for itself. */
class AxiomValueConverter extends DefaultValueConverter {
    protected override runConverter(rule: GrammarAST.AbstractRule, input: string, cstNode: CstNode): ValueType {
        return ['STRING', 'TEXT'].includes(rule.name) ? input.slice(1, -1) : super.runConverter(rule, input, cstNode);
    }
}

const parser = {
    TokenBuilder: () => new AxiomTokenBuilder(),
    ValueConverter: () => new AxiomValueConverter(),
    ParserErrorMessageProvider: () => new AxiomParserErrorMessageProvider(),
    // Three tokens settle every choice of these grammars, as in `some x in`,
    // and alternatives are tried in order. Unbounded lookahead would read a
    // whole formula before choosing, and report a mistake in it at its start.
    ParserConfig: () => ({ maxLookahead: 3 })
};

/**
 * The languages beside Tonto's: documents of axioms, states and queries. They
 * are generated as a project of their own (`langium-config.axioms.json`), so
 * that Tonto's parser and the types of its AST stay what they were.
 */
export function createAxiomServices(): Record<'axioms' | 'state' | 'query', LangiumCoreServices> {
    const shared = inject(createDefaultSharedCoreModule(EmptyFileSystem), TontoAxiomsGeneratedSharedModule);
    const create = (generated: Module<LangiumCoreServices, LangiumGeneratedCoreServices>): LangiumCoreServices => {
        const services = inject(createDefaultCoreModule({ shared }), generated, { parser });
        shared.ServiceRegistry.register(services);
        return services;
    };
    return { axioms: create(TontoAxiomsGeneratedModule), state: create(TontoStateGeneratedModule), query: create(TontoQueryGeneratedModule) };
}
