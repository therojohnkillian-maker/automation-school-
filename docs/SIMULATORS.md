# Simulator simplifications

Learners and trainers should know where the simulators differ from real equipment. The app is for training only.

## Circuit (wiring) simulator
- Calculates behaviour from what was wired. Nothing is scripted.
- Supply is ideal: UK nominal 230/400 V 50 Hz (line-to-line exactly 400 V, line-to-neutral shown as 231 V). Control is 24 V DC from G1.
- Contacts are fully open or fully closed. No contact bounce, arcing or wear.
- No voltage drop, cable length, capacitance or transients.
- Unpowered parts take their voltage through loads (coils, lamps, motor windings) by nodal analysis. This is why back-feed and open returns read realistically. Floating conductors read 0 V; real meters may show "ghost" voltages.
- A short between two different potentials trips the nearest protective device: the PSU output first (24 V side), then F1, then Q1. N–PE faults do not trip an RCD.
- MPCB/MCB trip on short circuit only. The thermal overload F2 is the only overcurrent model.
- 24 V coils and lamps burn out if they get more than 100 V AC.
- Coils: 120 Ω, pull in at 20 V DC, drop out below 10 V DC. Lamps: 576 Ω.
- 0 V is treated as its own reference. It is not shown bonded to earth.

- Terminal strips: each terminal number is one connection point; panel and field wires land on the same point.
- Resistors are ideal. Switches (S1 in M1) stay where they are put; push buttons spring back.
- No ammeter in the simulator yet: current is taught with a clamp meter in Learn and checked in the Prove test.

## Instruments (M2)
- 3-wire sensors switch only when their supply (BN–BU) is at least 18 V. PNP links BN to BK, NPN links BK to BU. Supply draw is modelled as 2.4 kΩ.
- Digital inputs are 3 kΩ between the input and its common, ON above 15 V either polarity (bidirectional input groups).
- A 2-wire transmitter is an ideal current source from + to −, limited to 3.8–20.5 mA (NAMUR NE 43 style), and 3.6 mA when failed. It needs at least its minimum voltage (10 V here); with less, the current falls to whatever keeps 10 V across it. Reversed or unpowered, it passes no current.
- Analog inputs and trip amplifiers are 250 Ω. Raw count 4 mA = 0, 20 mA = 27648, and 32767 outside −4864…32511 (VERIFY).
- Trip amplifier relays energise on alarm, with hysteresis. Supply to the trip amplifier is not modelled.
- No noise, cable capacitance or screen effects are modelled. Shielding is taught in Learn and Prove.

## Motor and overload
- States: stopped, starting, running, stalled, two phases only, coasting.
- Synchronous speed = 120 × f / poles. Running speed is the nameplate rated speed.
- Starting current = 6 × FLC for 1.2 s (VERIFY). Two-phase stall = 5 × FLC, losing a phase while running = 1.73 × FLC (VERIFY).
- Overload: first-order thermal model (time constant 100 s), trips at about 1.2 × setting, about 3 s at 7.2 × setting (simplified Class 10, VERIFY). It cannot be reset until it has cooled.
- No mechanical load curve. Acceleration is linear.
- 6-terminal motors (M3): each winding is a load between its 1 and 2 ends. The engine compares the voltage across the windings with the nameplate winding voltage: about 1 = correct; about 0.58 = star on a delta-rated motor (starting current × 1/3, acceleration about 3 × slower, running current 1.3 × FLC, so a starter stuck in star trips the overload in about half a minute); about 1.73 = delta on a star-rated motor (running current 2.5 × FLC). These multipliers are teaching values, not a motor model (VERIFY).
- An open winding can show voltage across it but carries no current. Two working windings stall the motor as single-phasing does.
- Insulation: each line terminal has 500 MΩ to PE by default; an insulation fault lowers one winding. The meter's IR range (500 V) reads MΩ and shows ">999 MΩ" above its range; the Ω range shows OL above 40 MΩ.
- Star-delta overload current: if a 6-terminal motor runs in delta through a delta contactor (no links in its terminal box), the overload feeding U1/V1/W1 is taken to carry winding current = line current ÷ √3. Otherwise it carries line current.
- Contactors release 30 ms after their coil loses voltage (pick-up is instant). This is why two contactors that change over at the same instant overlap without an interlock (VERIFY: typical release times vary by size and make). A contactor that keeps dropping out and pulling back in more than 5 times a second is reported as relay chatter.
- A push button press always lasts at least 150 ms of simulated time, as a real press does.
- On-delay timer: contacts 15-16 (NC) and 17-18 (NO) change over when the set time has elapsed with the coil energised; they reset as soon as the coil is de-energised. No timing tolerance.
- Soft starter: output follows the run signal (IN1-COM at 15 V or more). The motor fed from it starts at the current limit (× FLC) and reaches speed in the ramp time. If a supply phase is missing when the run signal comes on, it trips to FAULT until the run signal is removed. No soft stop, no bypass contactor model, no thyristor voltage waveforms.

## Multimeter and voltage indicator
- The meter is true-RMS: V~ shows only AC, V= only DC, so the wrong mode reads about 0.
- Ω refuses to read if the circuit is live or still connected to a supply conductor (including N and 0 V), and records a safety event.
- The voltage indicator shows voltage bands, not exact values. A faulty indicator shows nothing, which is why prove-test-prove matters.

## Safe isolation procedure
- Follows common UK practice: identify, switch off, lock and tag, prove-test-prove at the point of work, then decide. Your site procedure takes precedence (VERIFY #5).

## 3D equipment view (pilot, DOL starter)
- Generic devices built from simple shapes in code. They are not models of any manufacturer's product.
- The 3D view has no electrical logic. It shows what the circuit simulator reports (Q1 handle, KM1 flag, F2 trip flag and dial, push buttons, lamps, motor shaft) and sends button presses back to it.
- The motor shaft is shown slowed (1.2 rev/s at rated speed), because real speed would strobe on screen. A stalled motor shakes.
- KM1 terminals 2/4/6 are taken by the overload's plug-in pins, so they are not drawn. The supply, F1 and G1 appear only in the drawing.
- Terminal labels appear when you zoom in. Tapping one places a meter probe on the same terminal as in the drawing.
- Motor terminal box: IEC layout (W2 U2 V2 over U1 V1 W1) with delta links fitted. W2, U2 and V2 are shown but cannot be probed in this version.

## Protection (M4)
- MCBs (`mcb2`, `mcb3`) with a curve and rating trip instantly at a fixed multiple of In: B 4×, C 7.5×, D 15× (mid-band; the real bands are about 3–5, 5–10 and 10–20 × In, VERIFY). Their thermal element is an I²t model with a 60 s time constant, tripping at about 1.45 × In. MPCBs with a setting trip instantly at 13 × the setting and thermally like an overload relay.
- Current through a device is worked out from the loads downstream of it (resistive loads from the circuit solution, motors from the motor model). Upstream devices carry downstream current. On a short circuit the device with the smallest rating trips first (discrimination).
- RCDs compare the current out on the line pole with the current back on the neutral pole and trip at 75% of IΔn (they must trip between 50% and 100%; VERIFY). The test button trips a healthy, supplied RCD. A borrowed neutral trips it as soon as the load runs.
- Heaters are resistive loads with frame insulation to PE (100 MΩ healthy). With the PE wire broken, the frame takes the voltage of the fault.
- Motor winding temperature: 40 °C ambient, rising 80 K at full-load current (× a cooling factor), time constant 40 s (heavily compressed: real motors take tens of minutes). Heating is capped at 1.5 × FLC so a normal start does not overheat.
- PTC thermistor chain: about 250 Ω cold, 4 kΩ at 150 °C (simplified curve). The thermistor relay trips above 3.6 kΩ, on an open sensor circuit and on a short (below 20 Ω), and resets only below 1.6 kΩ (VERIFY against relay data).
- Overload trip class: time constant = class × 28 s (class 10 ≈ 8 s at 7.2 × setting).

## Variable speed drives (M5)
- Generic drive, generic parameter names (not a maker's parameter numbers). Powered when at least two supply phases are present; a missing phase trips "input phase loss" as soon as the drive is loaded.
- Internal +24 V (DI supply, DICOM 0 V) and +10 V (pot supply, AGND 0 V). Digital inputs are PNP, ON above 15 V. AI1 0–10 V (100 kΩ input, so a pot reads slightly low), AI2 4–20 mA across 250 Ω. Relay outputs: RO1 closes while running, RO2 on a fault.
- Output frequency ramps at rated Hz ÷ ramp time. Speed follows frequency (rated rpm at rated Hz). The output voltage is not modelled as a measurable voltage: read the display.
- Motor current = FLC × (0.3 + 0.7 × |torque|), torque = load torque (constant, or × speed² for fans and pumps) + inertia × acceleration ÷ 25 Hz/s. Overcurrent trip above 2 × FLC. Braking power (torque × speed) above 0.15 × rated with no braking resistor trips "overvoltage" after 200 ms. Coast stop turns the output off at once.
- Motor protection uses the rated current entered in the drive: I²t with a 60 s time constant, tripping at 1.44.
- PID: PI only. Integral term clamped to the frequency limits (anti-windup). Pump pressure model: 8 bar × (f/50)² × (1 − 0.5 × demand), first-order lag 1.5 s. AI2 below 2 mA while it is the reference or feedback trips "AI2 signal lost".
- No contactor-on-output transients: a motor disconnected on any phase while running gives "output phase loss" after 100 ms.

## PLC and ladder (M6)

- `src/engines/plc/plc.ts`: a small IEC 61131-3 style PLC. Each scan copies inputs (forces applied) into the process image, solves rungs top to bottom, then writes outputs. Rungs are blocks in series; each block is parallel branches of contacts in series. Contacts: NO, NC, rising/falling edge (P/N), compare (CMP). Outputs: COIL, SET, RESET, TON, TOF, TP (preset in ms), CTU (counts rising edges of rung power, reset tag), MOVE, MATH (INT results truncated). Scan time 10 ms. STOP mode turns outputs off; single scan solves the logic once with outputs off. Double coils are reported before the program runs.
- Addresses are generic (I0.0, Q0.0, M0.0, IW64, MW, MD), not one maker's. Analog raw range 0–27648 = 0–100 %.
- `machines.ts`: motor starter station, packing conveyor (25 %/s belt, B1 window 82–92 %), header tank (+4 %/s pump, 1.5 %/s outflow, LSHH at 95 %), sump pump station (2 or 5 %/s inflow, each pump −4 %/s). Faults: input stuck, output dead, program rung replaced.
- `sim.ts`: PLC + machine stepped together; `runPlcChecks` drives Build checks, Break symptom checks and template T6.
