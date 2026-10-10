# Destructive cleanup

This module creates nothing outside its own directory. It opens no network
connection, reads no credential and touches no cloud project. `make clean`
removes everything it generates.

```bash
make clean          # removes results/*.json and results/*.md
rm -rf node_modules # removes the two devDependencies
```

## If you adapt this into a real deployment

The design in the companion article places the boundary in its own project.
That is the unit of deletion, and it is the reason to put it there.

```text
1. Stop traffic at the boundary's ingress before anything else, so no new
   account number arrives while you are deleting the thing that protects it.
2. Export the audit records to the destination outside the project first.
   Deleting the project deletes the logs that say what you deleted.
3. Destroy the token vault's contents, then the vault.
4. Disable the key versions. Wait. Then schedule destruction. A destroyed key
   version makes every row it wrapped permanently unreadable, including rows
   you have forgotten about in a backup.
5. Delete the project.
```

Step 4 is the one that is not reversible and the one people run first. A
disabled key version produces exactly the same failures as a destroyed one,
which is what makes disabling a safe rehearsal for destroying.
