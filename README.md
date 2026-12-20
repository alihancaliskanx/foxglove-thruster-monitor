# Thruster Monitor

A Foxglove Studio extension panel for real-time thruster RPM, thrust direction, and load visualization on USV (2-thruster) and ROV (8-thruster vectored) marine vehicles.

## Topics

The panel subscribes to `sensor_msgs/msg/JointState` messages where:

- `name[]` contains thruster identifiers (for example `thr1`, `thr2`, ..., `thr8`).
- `velocity[]` contains signed thruster speeds in RPM (positive for forward/upward thrust, negative for reverse/downward thrust).

If no topic is configured in panel settings, the panel automatically subscribes to the first available topic ending with `/motors/rpm` (such as `/<vehicle>/motors/rpm`).

## Layouts

- **Auto (`auto`)**: Selects the USV view for 2 thrusters, the ROV view for 8 thrusters, and the bipolar list view for any other count.
- **USV (`usv-2`)**: Top-down catamaran silhouette with Port (`thr1`) and Starboard (`thr2`) pods, proportional forward (cyan) / reverse (amber) thrust vectors, RPM readouts, and load bars.
- **ROV (`rov-8`)**: Top-down 6-DoF vectored ROV silhouette with 4 angled 45-degree horizontal corner thrusters (`T1`–`T4`), 4 vertical thrusters (`T5`–`T8`) with load rings and direction indicators, plus per-thruster RPM/load bars.
- **List (`list`)**: Horizontal bipolar RPM bar chart (`-maxRpm` to `+maxRpm`) supporting any thruster count.

## Panel Settings

| Setting | Description | Default |
| --- | --- | --- |
| **Topic** | `sensor_msgs/msg/JointState` topic name | Auto-detect first `*/motors/rpm` |
| **Layout** | Visualization mode (`auto`, `usv-2`, `rov-8`, `list`) | `auto` |
| **Max RPM** | Full-scale RPM used for vector scaling and load percentage | `6000` (2 thrusters), `3500` (8 thrusters), `4000` (other) |

## Installation

### From a `.foxe` package

Drag and drop the generated `.foxe` file into Foxglove Studio, or install it through **Extensions -> Install local extension**.

### From source

```sh
npm install
npm run build
npm run package
```

To install directly into a local Foxglove desktop installation:

```sh
npm run local-install
```
