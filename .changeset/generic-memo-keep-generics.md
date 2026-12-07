---
"@padosoft/react": patch
---

`genericMemo` now keeps the wrapped component's generic call signature instead of collapsing type parameters through `ComponentProps`, so invariant props such as react-hook-form `Control<T>` type-check at call sites.
