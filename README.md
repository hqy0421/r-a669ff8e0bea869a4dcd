# ConserveField

ConserveField is an offline condition workbook for collection staff who need to compare one physical inspection point across installation and transport. The glazed jar, paper study, inspection photographs and case history are synthetic.

## Run

Use Node 22.18 or newer and npm. Install the Expo toolchain once, then use the bundled evidence offline.

```sh
npm install --no-audit --no-fund
npm run typecheck
npm test
npm run demo
npm run build:web
npm run web
```

The core tests and replay can also run on a clean checkout using `node --test tests/*.test.mjs` and `node scripts/replay.mjs`. Build output is in `dist/`. Use `npm start` with a compatible Expo SDK 54 client or native development build for camera capture. The web app uses bundled photos for offline practice. Native captures go in the app document directory. Browser and native workbooks use local storage provided by AsyncStorage and are independent. There is no network sync.

## Walk through the workbook

1. Open **Reinspect**, select **Rim**, then choose **Before obs-2** and **After obs-3**. The view changed and the old ruler was unverified. The app retains both photos and shows an uncertain change with no difference in millimeters. Choose **Before obs-1** and **After obs-4** to see the measurable front-on follow-up.
2. Open **Transfer**. The seeded transfer from Study store to North gallery still refers to observations 2 and 3. The foot ring has no paired evidence, and the Loading bay humidity reading is out of limits during transit.
3. Open **Capture**, select the inspection point and a sample or native photo, then mark two ruler positions and enter their actual distance. Use **Crack points** to mark the path in order. In the sample jar photos the prominent ruler ticks around image x=60 and x=180 are 20 mm apart. Verify the ruler only when its marks are in the same plane as the crack. Save observations with uncertain rulers to retain the visual evidence.
4. Sign a new dispatch, take and save a later observation for the rim, then sign receipt. Open each frozen photograph from the dossier. Add a temperature and humidity reading or a change explanation in **Conditions**. Leave the time empty for the device clock or enter a UTC minute. Only readings and explanations within the checkpoint window contribute to the transfer environment summary.
5. Open **Corrections** (also listed under **Tools**). The seeded glazed jar has one Loading bay hand copy (`reading-8`, 22 °C / 68 % RH) with two different correction slips that returned in separate offline batches — `correction-11` (22 / 64, batch B-07) and the later `correction-12` (22 / 72, batch B-09, which also writes “North gallery” as the slip location). Both are listed in arrival order with their deltas, batch provenance and status, and neither is effective while pending. Set the reviewer name, choose **Approve and adopt** on one slip (or **Reject correction**); the original card stays on screen and in the workbook. Approving the later slip changes the effective values to 22 / 72 while the sampling still resolves as `reading-8` at **Loading bay** at the original time and object; approving the other slip afterwards marks the first as **Superseded** without deleting it. The embedded journey, the **Transfer** dossier and the **Environment** list all show the same effective reading and retain a link to the original hand-copy values. Use **Receive a correction batch** to log a new slip against any reading, including tolerant payload keys if the batch export arrives as JSON.

## Evidence rules

- A photo carries original dimensions, object and anchor identity, direction, timestamp, ordered crack points and an optional ruler. In locally verified calibration, the photo's pixel-space polyline length is converted to millimeters by the ruler.
- The baseline only permits comparison between two chronological observations of the same anchor with the same direction, verified scales and usable traces. An absolute difference of up to 0.50 mm is stable. Environment flags give context.
- Dispatch freezes a list of anchor and observation IDs from its cutoff. Receipt uses the same anchor list and evidence captured during the journey, excluding the dispatch observation itself. Missing checkpoint evidence stays visible. New observations do not replace signed IDs.
- Hand-copied readings are append-only originals: a correction references one `readingId` and never mutates or deletes the original row. A correction carries only proposed numeric values plus slip provenance (the location/time written on the slip, batch, corrector, arrival time and note). While corrections are `pending`, the original reading stays effective; arrival order never promotes a later batch.
- A correction becomes effective only through an explicit approve decision (`correction-approve` / `correction-adopt` and aliases). There is at most one adopted correction per sampling; approving another marks the previous adoption `superseded` and keeps both records. Rejected and superseded slips remain queryable. The effective reading is the original `Reading` identity (`id`, `objectId`, `at`, `location`) with the adopted correction's `celsius`/`humidity` — even when the approved slip itself filled a new location. `conditionsBetween`, `environmentalSeries`, `transferStations` and `inspectTransfer`/`inspectionDocument` all resolve through the same `effectiveReadings`, so the Transfer window, Environment list and Journey view agree and can always show the retained original values. Correction commands use the same serialized, persisted session queue as the rest of the workbook and are included in the activity register and notebook audit.
- The app stores a version-one workbook and serializes writes before exposing each new snapshot. Active form drafts are held in memory while their screen remains open.

## Workbook tools

The **Tools** tab opens the correction receiving desk, the photo library, consecutive-condition comparisons, climate series, excursion groups, the custody register, journey stations and workbook activity. The **Corrections** tab is the receiving-desk workflow: compete batch-arrived correction slips side by side against the immutable original, approve or reject each one, receive new batches, and review the journey conditions below the queue. Open an inspection round to check off selected points with their original photographs and notes. In **Care actions**, assign a follow-up from a specific photograph, find work by due date and record its completion. Both workflows persist locally and appear in the activity register. The custody register can share the selected transfer report as text, including the retained original hand-copy values and the adopted correction reference.
