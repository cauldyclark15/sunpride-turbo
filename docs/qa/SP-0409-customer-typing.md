# SP-0409: customer keyboard-input verification

## Scope

Check Customers > Add customer on a physical Senraise H10 or Redmi using a shrunk DEV release build before changing the customer form or its priority. The issue's existing keyboard trials used a debug build; they are not release-build confirmation. Keep the current critical priority until the release check has a result.

Do not change validation, required fields, normalization or keyboard settings to hide the symptom. The possible relationship to SP-0343 and SP-0354 is unproven.

## Prepared baseline

Rebase `sp/409` onto `origin/main` first, preserving the existing preparation commit, and record the resulting source revision. Do not change the customer form before the baseline check. Build from the assigned worktree, with native Linux JDK 17 and the existing Android SDK:

    cd /home/jc/cnc/.worktrees/sp-409/apps/field-android
    export JAVA_HOME=/usr/lib/jvm/java-17-openjdk-amd64
    export ANDROID_HOME=/work/android-sdk
    flock /tmp/sp-gradle.lock ./gradlew assembleDevRelease \
      -PSUNPRIDE_DEV_API_ORIGIN=http://127.0.0.1:5032 \
      -I ../../docs/qa/SP-0409-local-transport.gradle \
      -Pkotlin.compiler.execution.strategy=in-process --console=plain

This uses the release build type: R8 minification, resource shrinking and ARM libraries. Sign the unsigned DEV artifact using the existing debug signing identity for local installation only. Its application ID must be com.sunpride.field.dev, not the installed beta application. Do not publish this artifact.

The unmodified release manifest permits HTTPS only. For the isolated reverse-port check, the opt-in `SP-0409-local-transport.gradle` init script overlays the existing src/debug/AndroidManifest.xml and src/debug/res on the DEV flavor during `androidComponents.finalizeDsl`; do not turn on debugging or change the R8 configuration. Applying the overlay in `projectsEvaluated` is too late: verify the resulting release manifest has `android:networkSecurityConfig` and is not debuggable. Record this local-transport-only difference explicitly. Keep the ordinary release artifact separately; the localhost artifact is a typing-test artifact, not a shippable build.

Use only the assigned lane database and port 5030. One generated, clearly named sample mapping account and the normal customer reference lists suffice; no real customer data or production account is needed. Keep generated passwords outside the repository and never print them.

## Physical check

Wrap the whole install, typing, inspection and restoration session in:

    /home/jc/.hermes/scripts/sunpride-ops/phone.sh bash -c '...'

Inside that wrapper use only /work/android-sdk/platform-tools/adb -s "$PHONE". The host API stays on port 5030; the APK above uses device port 5032, reached with reverse tcp:5032 tcp:5030. Never start an emulator, clear app data, replace com.sunpride.field.beta, or interrupt another phone holder. Preserve any existing DEV work; use the sample account in the lane.

1. Record device model, keyboard, screen size and the exact DEV artifact. Record the installed beta identity without changing it.
2. Sign into the sample account, open Customers > Add customer and focus Registered Name.
3. Tap the real on-screen keyboard to enter qwertyuiop at approximately 3 and 5 characters per second. Repeat each speed five times. Read the displayed text after each trial; record the actual elapsed time rather than only the requested sleep interval.
4. Repeat with 09171234567 in Mobile No., retaining the leading zero. Include the same keyboard-and-speed comparison in Messages > Search.
5. If reproduced, fix the input path and repeat the identical release-build trials. Also check cursor insertion, deletion, paste, moving between fields, immediate Save as draft and reopening the saved draft. Confirm that saved values match the visible values, allowing only existing blur normalization.
6. Save screenshots or a recording and the actual observed values. Keep synthetic-storage instrumentation results separate from the real app and keyboard proof.
7. Remove the lane reverse and verify the beta identity is unchanged before releasing the phone.

For numeric-keypad repeats, select the existing number by touch and clear it with the keypad's backspace. Keep hardware Ctrl+A/Delete experiments separate: those returned empty numeric entries on both comparison artifacts and are not the phone-only typing acceptance. Always verify the field is empty and focused before starting a timed trial; a failed clear or missing focus invalidates preparation, not the subsequent typing result.

A successful build, JVM test, whole-string text injection or fake-storage screen test does not establish that real keyboard input is correct on a slower phone. If release trials do not reproduce the problem, record that result and lower the priority rather than claiming an unverified fix.

## Client sources

Reviewed the topic through docmem and the retained client documents: Loren's 26 November customer-enrollment guide and review; the 8 December draft-completion guide and review; the 18 December SFA flowchart summary and Phase 1 approach (Wave 0 outlet census/offline client); the 18 December Gemini notes, Misha record and screens-review notes; and the newer 21/22 December meeting reviews, including the 22 December customer-mapping focus and evidence requirement.

The sources require capturing customer names and contact details but specify no typing-rate restriction. Their historical required-field differences do not authorize a validation change in this input-loss issue. No feature-policy difference needs to be resolved for this check.
