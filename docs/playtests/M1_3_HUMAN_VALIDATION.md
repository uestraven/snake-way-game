# M1.3 Human Validation Guide

**For the project owner.** No source reading required. About 45 minutes, plus a
20-minute session at the end.

This milestone is persistence only. Movement is unchanged from M1.2 — the
feedback you gave about jumping and flight is recorded in
`docs/design/M2_GAMEPLAY_REFINEMENT_BACKLOG.md` and deliberately not
implemented.

**The question this guide exists to answer is the last one: would you trust
this with a pilgrimage that takes a year?**

---

## 1. Launch

```bash
cd snake-way
npm install            # only if you have not already
npm run dev            # then open http://127.0.0.1:5173/
```

You now arrive at a **main menu** rather than straight into the game.

| | |
| --- | --- |
| `Esc` | pause menu — Resume, Save, Save and quit, Journal, Save management |
| `F2` | technical readout |
| `F1` | developer tools — **using these stops the session saving, on purpose** |

Movement is as it was: `W` forward, `Shift` run, `Ctrl` brake, `Space` jump,
`F` fly, `[`/`]` speed target.

**A note on the save indicator.** Top right. It appears as `saving…`, then
`saved` for a couple of seconds, then disappears. If it ever says `SAVE FAILED`
or `SAVING BLOCKED`, that is something I want to hear about with whatever it
says after the dash.

---

## Test A — Basic persistence

1. **New pilgrimage.** The menu offers nothing else on a fresh browser, which
   is itself the first check: Continue should not be there.
2. Run for a minute or two. Watch the save indicator appear every five seconds
   or so.
3. Press `F2` and **write down** route position, lifetime running experience
   and stamina.
4. `Esc` → **Save and quit**. You should return to the main menu, and it should
   now show a summary with your route position and last save time.
5. **Continue journey.**
6. Check the three numbers against what you wrote down.

**What should happen:** the position matches to the metre, the experience
matches, the stamina matches. The game is **paused** when you continue — you
have to press `Esc` or move to start. That is deliberate (you should never
resume into motion you did not ask for).

**Question 1: did everything come back exactly?**

---

## Test B — Browser restart

1. Start a journey and run for a few minutes.
2. Wait for a `saved` indicator.
3. **Close the browser entirely.** Not just the tab — quit it.
4. Reopen and go to `http://127.0.0.1:5173/`.
5. Continue.

**What should happen:** you are within about five seconds of travel of where
you were. At 100 m/s that is 500 m; at the 300 m/s ceiling it is 1.5 km. That
window is the autosave interval and it is the honest limit of a crash: anything
not yet written is gone.

**Question 2: is the amount you lost acceptable?** If five seconds feels like
too much, it is one number in one file.

---

## Test C — Falling, and the thing I most want tested

This is the requirement the whole milestone turns on.

1. Run until you have some experience — a minute is plenty. Note it in `F2`.
2. **Fall off the road on purpose** and let yourself drop past the point of no
   return (140 m below the road; about three and a half seconds).
3. Confirm the journey resets to kilometre zero and your experience survived.
4. **Close the browser and reopen it.**
5. Continue.

**What should happen:** kilometre zero, experience intact, attempt number
increased. **The fall must not be undone by reloading.**

Then: `Esc` → **Journey journal**. Your failed attempt should be listed with
how far it got, how long it lasted, and where it ended.

**Question 3: did the reload honour the fall, or did it give you back the
journey you lost?**

If it ever gives it back, that is the most serious possible finding and I want
to know immediately.

> **The one case where it legitimately will.** If the browser dies in the
> fraction of a second between the fall and the save being written, the fall is
> not recorded and you resume the attempt that fell. That is a real limit of a
> browser game — a write takes a few milliseconds and cannot be made
> instantaneous — and it is written down rather than hidden. You would have to
> kill the browser at an almost impossible moment to see it.

---

## Test D — Airborne and flight

1. Jump, or press `F` to fly and climb a little.
2. **While still in the air**, press `Esc`.
3. **Save and quit**, then **Continue**.

**What should happen:** you are still in the air, at the same height, with the
same velocity and the same stamina, **paused**. Nothing has put you back on the
road and nothing has cancelled your fall.

4. Press `Esc` to resume and see what happens next — if you were falling, you
   continue falling.

**Question 4: were you still where you left yourself, moving as you were?**

Try the same thing while *falling off the road* but before the point of no
return. You should resume mid-fall with a chance to fly out of it.

---

## Test E — Backup

1. `Esc` → **Save management**. Read the paragraph about browser storage; I
   want to know whether it sounds alarmist or accurate.
2. **Export save.** A `.snakeway-save.json` file downloads, with the date and
   your kilometre in the name.
3. Resume and make more progress — a few hundred metres is enough.
4. Save management → **Import save** → choose the file you exported.
5. You should get a warning that the backup is **older**, saying in kilometres
   what you would lose.
6. Cancel. Confirm your current progress is untouched.
7. Try it again and **accept** this time. The session ends and you are returned
   to the **main menu** — that is deliberate, because the journey you were
   playing is no longer the saved one. Press **Continue**: you should be at the
   backup's position, with the backup's experience.

**Question 5: was the warning clear enough that you could not do this by
accident?**

---

## Test F — Two tabs

1. With a journey running, open a **second tab** on the same address.
2. Look at the second tab: it should reach the main menu, and its save
   indicator should say the pilgrimage is open in another tab.
3. Do things in the first tab for a while.
4. Close the second tab, then reload the first and Continue.

**What should happen:** the first tab's progress is intact. The second tab
never writes.

**Question 6: did the second tab stay out of the way?**

---

## Test G — Extended session

The one that cannot be rushed.

1. Play normally for **at least 20 minutes**. Run, jump, fly, fall, recover.
2. Watch for the save indicator appearing regularly.
3. **Watch for stutter.** A save should be invisible: the snapshot takes half a
   microsecond and the write happens afterwards. If you feel a hitch every five
   seconds, that is a defect.
4. Save and quit, Continue, and check the journal's statistics look right.

**Question 7: did you ever feel the game saving?**
**Question 8: do the journal's numbers match what you actually did?**

---

## 2. Things to try breaking

- Press `Esc` and `Save` repeatedly, fast.
- Save while mid-jump, mid-flight, mid-fall, mid-brake.
- Fall at the exact moment an autosave happens (hard to time; worth trying).
- Open the developer tools (`F1`), teleport somewhere, then reload. **Your save
  should be the pre-teleport one** — developer tools deliberately stop the
  session saving so they cannot contaminate a real journey.
- Import a file that is not a save at all. It should refuse and leave your save
  alone.

---

## 3. Feedback table

| | Your answer |
| --- | --- |
| 1. Did everything come back exactly after save and quit? | |
| 2. Is the five-second crash window acceptable? | |
| 3. **Did a reload ever give back a journey you had lost?** | |
| 4. Were airborne and flight states restored faithfully? | |
| 5. Was the older-backup warning clear enough? | |
| 6. Did the second tab stay out of the way? | |
| 7. Did you ever feel the game saving? | |
| 8. Do the journal's numbers match what you did? | |
| 9. Does the main menu tell you what you need before Continue? | |
| 10. Is the storage warning accurate or alarmist? | |
| 11. **Would you trust this with a pilgrimage that takes a year?** | |

---

## 4. What is deliberately missing

- **No cloud saves, no accounts, no sync.** Saves are in this browser on this
  device. Export is the backup mechanism.
- **No save slots.** One pilgrimage per browser profile.
- No production artwork for any of the menus — placeholder styling throughout.
- No Goku, no textures, no sound; clouds are still a plane and fog.
- No Princess Snake quest, no King Kai.
- **No movement changes.** Your jumping and flight feedback is in the M2
  backlog, recorded and not acted on.

---

## 5. What I cannot promise, stated plainly

1. **Browser storage is not permanent.** Clearing site data, private browsing,
   storage eviction under pressure, or moving browsers will lose your saves.
   Save management can ask the browser for persistent storage, and the browser
   may say no. **Export backups.**
2. **A save is not tamper-proof.** The checksum catches corruption, not
   editing. It is your save on your machine.
3. **A crash loses whatever has not been written** — at most five seconds of
   simulated travel, and in the worst case a fall that had just happened.
4. **Closing the browser mid-game is best-effort.** The page-hide save usually
   lands, and cannot be guaranteed to. Use Save and quit when you mean to stop.
5. **An imported old backup can roll you back**, including undoing a failed
   attempt. That is your decision to make, and it takes two confirmations.

---

## 6. Milestone status

| | |
| --- | --- |
| M0 – M1.1 | complete; human validated (M0.1's speed fixtures never were) |
| M1.2 | complete; **human validation still pending** |
| M1.3 | development and automated validation complete |
| M1.3 human validation | **PENDING — this document** |
| M1.4 | not started |
| M2 gameplay refinement | backlog recorded, nothing implemented |

M1.2's experimental parameters — the 300 m/s ceiling, the terrain
distribution, the progression anchors, the stamina and flight values — are
still awaiting your approval. M1.3 does not change or approve any of them.
