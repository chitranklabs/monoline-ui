---
"@chitrank2050/monoline-docs": patch
---

Recover automatically from an output lock left by a build that was killed mid-promotion: the next build restores the last-good files and continues instead of failing until the lock is deleted by hand.
