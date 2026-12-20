// Turbopack can drop the action ID on re-exported bindings, breaking client calls (#21).
export default {
  meta: { name: 'wwfm' },
  rules: {
    'no-unused-imports': {
      create(context) {
        return {
          ImportDeclaration(node) {
            for (const variable of context.sourceCode.getDeclaredVariables(node)) {
              if (!variable.references.length && !variable.eslintUsed) {
                context.report({ node: variable.identifiers[0], message: 'Unused import.' });
              }
            }
          },
        };
      },
    },
    'no-reexports': {
      create(context) {
        return {
          Program({ body }) {
            if (!body.some(node => node.directive === 'use server')) return;
            for (const node of body) {
              if (node.exportKind === 'type') continue;
              if (
                node.type === 'ExportAllDeclaration' ||
                (node.type === 'ExportNamedDeclaration' && !node.declaration)
              ) {
                context.report({
                  node,
                  message: 'Import server actions directly from the module that defines them.',
                });
              }
            }
          },
        };
      },
    },
  },
};
