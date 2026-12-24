# Capabilities: what is there, on what, and what holds it up

One line for each thing that the engine offers. The lines are data
([capabilities.json](capabilities.json), `this.capabilities/1`); the tables below are
written from them. Each says where the capability is imported from, what goes in and what
comes out, on which backend it has been verified and by which test, which deliberate
defect that test has been seen to catch, who uses it from an installed package, and what
it does not do.

| | |
| --- | --- |
| ● verified | public, with a witness that CI runs on that backend |
| ◐ isolated | shown by a test or an example of its own, and by nobody who installed it |
| – absent | not there |
| ? untested | nobody looked |

**Node** has no picture and no Three. **Browser** is Chrome, with Firefox and WebKit where the
witness says so. **Rust** is a native process. **Leptos** is the same Rust in a page. Two
backends that are both verified agree within what the page of the capability says, and no
further: nothing here says that they are the same to the bit unless a line does.

`stable`: its format has a version, and one that is not known is refused. `bounded`: it does what is
written, within the limits that are written. `experimental`: it may change without a word.

```sh
node scripts/check-capabilities.mjs                  # every line holds
node scripts/check-capabilities.mjs --write          # and the tables are written again
node scripts/check-capabilities.mjs --installed DIR  # every entry opens where the package was installed, with the names that it declares
```

A line is refused when its witness is not in the tree or nobody runs it, when nothing has
ever made it fail ([controlled defects](controlled-defects.md)), when a level is claimed without a witness, or when a
public entry of the package belongs to no line. It says nothing of how good a capability
is, nor of what another engine has.

<!-- lines -->
<!-- end -->
