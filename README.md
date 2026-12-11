# Run and deploy your AI Studio app

This contains everything you need to run your app locally.

View your app in AI Studio: https://ai.studio/apps/4bcb6df1-8e2c-404a-a943-c189d0aef1ee

## Run Locally

**Prerequisites:**  Node.js


1. Install dependencies:
   `npm install`
2. Set the `GEMINI_API_KEY` in [.env.local](.env.local) to your Gemini API key
3. Run the app:
   `npm run dev`
=======
# Communication Systems Simulator

An interactive, web-based simulator designed to demonstrate and explore fundamental concepts in analog communication systems through signal generation, mathematical transformations, modulation, channel effects, demodulation, and signal reconstruction.

## 1. Project Overview

The Communication Systems Simulator is an educational project developed to provide a practical environment for understanding how information signals are transmitted and recovered in communication systems.

Rather than studying communication theory through equations alone, users can generate or upload signals, observe their behavior at different stages of a communication system, apply modulation techniques, introduce channel impairments, and compare the transmitted and recovered signals.

The simulator aims to connect theoretical concepts with practical observations through interactive controls, mathematical visualizations, and audio/video playback.

## 2. Project Objectives

The main objectives are to:

- Demonstrate the operation of fundamental analog communication systems.
- Explore signal behavior in both time and frequency domains.
- Implement and visualize different analog modulation techniques.
- Demonstrate the effects of attenuation and noise on transmitted signals.
- Understand receiver and demodulation operations.
- Compare original, transmitted, received, and reconstructed signals.
- Provide practical experiments that help users understand communication system performance.

## 3. System Features

### 3.1 Signal Generation and Input

The simulator supports different types of input signals:

- **Generated signals:** Sinusoidal, triangular, and pulse signals.
- **Audio input:** Upload audio files for communication experiments.
- **Video input:** Upload video clips of up to 30 seconds for transmission and reconstruction experiments.

Users can configure signal parameters and explore the original signal before applying communication-system operations.

### 3.2 Signal Analysis and Transformations

The simulator provides tools for examining signals and understanding their mathematical representations.

**Time-Domain Analysis**

- Amplitude variation with time.
- Signal waveform visualization.
- Comparison of signals at different processing stages.

**Frequency-Domain Analysis**

- Fourier Transform (FT).
- Magnitude and phase spectra.
- Frequency-component analysis.

**Hilbert Transform**

- Generation of quadrature signals.
- Analytic signal representation.
- Application in single-sideband modulation.

**Additional Visualizations**

- Phasor representation.
- Frequency spectrum.
- Spectrum waterfall visualization.

### 3.3 Amplitude Modulation (AM)

The AM module demonstrates conventional amplitude modulation and its variations.

**Conventional AM (DSB-FC)**

- Adjustable modulation index.
- Message, carrier, and modulated signal visualization.
- Observation of under-modulation, 100% modulation, and overmodulation.
- Frequency spectrum and sideband analysis.
- Envelope detection using a diode-RC detector.
- Adjustable RC time constant.
- Comparison of the original message and recovered signal.

**Double Sideband Suppressed Carrier (DSB-SC)**

- Suppression of the carrier component.
- Modulated signal and spectrum visualization.
- Coherent detection.
- Local oscillator synchronization and error exploration.

**Single Sideband Suppressed Carrier (SSB-SC)**

- Upper Sideband (USB) and Lower Sideband (LSB) selection.
- Phase-shift method using the Hilbert Transform.
- Filtering method for SSB generation.
- Coherent detection and signal recovery.
- Bandwidth and spectrum comparison.

### 3.4 Frequency Modulation (FM)

The FM module explores frequency modulation, where the instantaneous frequency of the carrier varies according to the message signal.

The intended experiments include:

- Message and carrier visualization.
- Frequency-modulated signal generation.
- Modulation parameter adjustment.
- Frequency spectrum analysis.
- Demodulation and recovered-signal comparison.

### 3.5 Communication Channel and Practical Effects

The communication channel allows users to investigate how transmission conditions affect signal quality.

The channel includes:

- **Attenuation:** Controls the amplitude of the transmitted signal using channel gain.
- **Additive White Gaussian Noise (AWGN):** Introduces random noise into the transmitted signal.
- **SNR Analysis:** Evaluates the relationship between signal power and noise power.

Users can investigate:

- Ideal transmission.
- Attenuation-only transmission.
- Noise-only transmission.
- Combined attenuation and noise.

The practical effects laboratory is intended to demonstrate these effects across supported signal types and modulation techniques.

### 3.6 Receiver and Signal Reconstruction

The receiver section demonstrates how transmitted information is recovered after passing through a communication channel.

Depending on the modulation technique, the simulator supports or explores:

- Envelope detection for conventional AM.
- Coherent detection for DSB-SC and SSB-SC.
- Receiver filtering.
- Local oscillator synchronization.
- Comparison of transmitted and recovered signals.

The simulator also aims to provide a clear view of the complete transmission process, from the original input to the final reconstructed output.

### 3.7 Audio and Video Experiments

The simulator extends communication-system experiments beyond simple mathematical signals.

**Audio Experiments**

- Upload and process audio signals.
- Listen to audio at different communication-system stages.
- Compare original, transmitted, received, and recovered audio.
- Investigate the effects of attenuation and AWGN on audio quality.

**Video Experiments**

- Upload video clips of up to 30 seconds.
- Preview the original video.
- Explore video processing and reconstruction.
- Compare the original and reconstructed outputs.

Audio sampling frequency and video frame rate are treated as separate parameters.

## 4. System Architecture

The simulator follows a communication-system workflow:

```text
        SIGNAL INPUT
             |
             v
    SIGNAL GENERATION
       AND ANALYSIS
             |
             v
       TRANSMITTER
             |
             v
        MODULATION
             |
             v
    COMMUNICATION CHANNEL
      |              |
  Attenuation       AWGN
      |              |
      +-------+------+
              |
              v
          RECEIVER
              |
              v
         DEMODULATION
              |
              v
      SIGNAL RECONSTRUCTION
              |
              v
     ORIGINAL vs RECOVERED
          COMPARISON
```

The architecture is organized into functional modules to support independent development, integration, testing, and future improvements.

## 5. Technologies and Tools

The project uses a web-based development environment and digital signal-processing techniques.

The technology stack should be documented according to the actual implementation.

- **Development environment:** Google AI Studio
- **Programming language:** Typescript
- **Signal processing:** Fourier Transform, Hilbert Transform, modulation and demodulation algorithms
- **Visualization:** Time-domain and frequency-domain signal plots
- **Version control:** Git and GitHub

## 6. Three-Week Development Plan

The project is organized into a three-week development period. Each week has specific development objectives, integration activities, and reporting requirements.

### Week 1 — Individual Module Development and Common Architecture

**Main focus:** Establish the foundation of the simulator and develop the assigned individual modules.

Planned activities:

- Define the overall simulator architecture.
- Establish common signal data formats and interfaces.
- Develop individual assigned modules.
- Implement initial signal generation and analysis functionality.
- Establish communication between modules.
- Test individual components independently.

**Expected outcome:** Functional initial modules and an agreed system architecture that supports integration.

**Weekly Report 1 — Friday Email**

The first weekly report should include:

- Work completed during the first week.
- Individual module development progress.
- Initial results and screenshots where applicable.
- Problems or technical challenges encountered.
- Tasks planned for the second week.

### Week 2 — Integration and Core Communication System Development

**Main focus:** Connect individual modules and implement the main communication-system workflow.

Planned activities:

- Integrate signal generation and transformation modules.
- Integrate AM and FM functionality.
- Connect modulation and demodulation stages.
- Integrate the communication channel.
- Implement or connect attenuation and AWGN effects.
- Test the complete transmission and reception process.
- Identify and resolve integration issues.

**Expected outcome:** An integrated simulator capable of demonstrating the main communication-system operations.

**Weekly Report 2 — Friday Email**

The second weekly report should include:

- Integration work completed.
- Progress on AM, FM, channel, and receiver functionality.
- Demonstrations or test results from the integrated system.
- Integration problems and their solutions or current status.
- Remaining tasks and priorities for the final week.

### Week 3 — Advanced Features, Validation, and Final Documentation

**Main focus:** Improve the simulator, validate its performance, and prepare the final project deliverables.

Planned activities:

- Implement or finalize advanced modulation features, including DSB-SC and SSB-SC.
- Complete practical channel-effect experiments.
- Validate demodulation and signal reconstruction.
- Test generated signals, audio, and video workflows.
- Correct identified errors and improve the user interface.
- Verify that the different modules operate consistently.
- Complete technical documentation.
- Prepare the final demonstration and presentation.

**Expected outcome:** A tested, integrated, documented simulator ready for demonstration and submission.

**Weekly Report 3 — Friday Email**

The third weekly report should include:

- Final development progress.
- Completed and remaining features.
- Validation and testing results.
- Important problems encountered and how they were addressed.
- Final project status.
- Documentation and presentation preparation.

### Weekly Reporting Requirements

A progress report is required every Friday throughout the three-week development period. Reports must be sent by email and should communicate:

1. **Progress:** What was completed during the week?
2. **Challenges:** What problems or difficulties were encountered?
3. **Next Steps:** What work is planned for the following week?

Reports should be concise, factual, and supported by screenshots or test results where appropriate.

## 7. Testing and Validation

Testing is an essential part of the project to ensure that the simulator demonstrates the expected theoretical behavior.

The following areas should be validated:

| Test Area            | Expected Observation                                |
| -------------------- | --------------------------------------------------- |
| Signal generation    | Correct waveform and configured frequency           |
| Fourier Transform    | Correct frequency components and spectrum           |
| Hilbert Transform    | Correct quadrature relationship                     |
| Conventional AM      | Correct modulation index and envelope               |
| Envelope detection   | Recovered envelope follows the message              |
| DSB-SC               | Correct carrier suppression and coherent recovery   |
| SSB-SC               | Correct sideband selection and signal recovery      |
| Attenuation          | Received signal amplitude decreases                 |
| AWGN                 | Noise affects received signal quality               |
| SNR                  | Correct relationship between signal and noise power |
| Audio reconstruction | Recovered audio resembles the original              |
| Video reconstruction | Reconstructed video preserves the intended content  |

Tests should be performed under ideal conditions first, followed by experiments involving channel impairments.

## 8. Expected Project Outcomes

At the completion of the project, the simulator is expected to provide:

- An interactive environment for studying analog communication systems.
- Working signal generation and analysis tools.
- Demonstrations of AM, DSB-SC, SSB-SC, and FM.
- Practical experiments involving attenuation and AWGN.
- Visualization of transmitter, channel, and receiver operations.
- Audio and video transmission/reconstruction experiments.
- Comparisons between original and recovered signals.
- Technical documentation and a final project demonstration.

## 9. Project Development and Contributions

The project is developed collaboratively, with individual responsibilities assigned to different functional modules.

Each contributor is responsible for:

- Developing their assigned functionality.
- Testing their module independently.
- Documenting implementation details.
- Communicating integration requirements.
- Reporting weekly progress.
- Supporting final system integration and validation.

All modules must follow the agreed system architecture and maintain compatibility with the shared application.

## 10. Future Improvements

Potential future improvements include:

- More advanced noise and channel models.
- Improved synchronization and carrier recovery techniques.
- More detailed receiver architectures.
- Additional modulation and demodulation techniques.
- Improved signal-quality measurements.
- More comprehensive audio and video transmission models.
- Enhanced visualization and user interaction.

## 11. Repository Structure

The repository structure may be organized as follows, depending on the final implementation:

```text
communication-systems-simulator/
│
├── src/
│   ├── components/
│   ├── modules/
│   │   ├── signal-generation/
│   │   ├── transformations/
│   │   ├── amplitude-modulation/
│   │   ├── frequency-modulation/
│   │   ├── channel/
│   │   └── receiver/
│   │
│   ├── utils/
│   └── main/
│
├── public/
├── assets/
├── documentation/
│   ├── weekly-reports/
│   └── screenshots/
│
├── README.md
└── [Project configuration files]
```

## 12. Contributors

**Project Team:**

| Contributor     | Assigned Module                 |
| --------------- | ------------------------------- |
| Mintewab Tariku | Signal Generation               |
| Yasmin Nassir   | Signal Transformations          |
| Yanet Dagne     | Amplitude Modulation            |
| Yeabsira Tamrat | Frequency Modulation            |
| Yasmin Nassir   | Communication Channel and Noise |
| Yanet Dagne     | System Integration              |

---

**Project:** Communication Systems Simulator
**Course:** Communication Systems
**Development Period:** 3 Weeks
**Development Environment:** Google AI Studio

*This project is intended for educational and experimental purposes. Its simulations are designed to demonstrate communication-system principles and may use simplified models compared with real-world communication hardware.*
