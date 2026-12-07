## Product documentation

docs/product/ explains the product to someone who does not write code. It is
committed with the code. Write it in short plain sentences: 20 words or fewer,
active voice, one instruction per sentence, each term used as
docs/product/glossary.md defines it. If you have the register-docs skill, load it.

When a task adds a feature or changes what a feature does:
1. Update docs/product/features/<feature>.md, or create it from
   .register/templates/feature.md. Add the task id to its tasks list and a line
   under "Changes" with the date and the task id.
2. If the page is new or its depends_on changed, rebuild the feature list and the
   graph in docs/product/index.md from the depends_on of every feature page. If
   the top of index.md does not yet say what the product is, write that too.
3. Add each new term to docs/product/glossary.md.
4. List the pages in the task's docs field, and commit them with the code.
In the memory file, under "Docs", list the pages you changed, or write none.
