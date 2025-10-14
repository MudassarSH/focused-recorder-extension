# Focused Screen Recorder

A Chrome extension that records only a specific rectangular region of the currently visible browser window instead of the full screen.

## Features

- **Focused Recording**: Records only the main content area of a webpage, excluding sidebars, headers, and browser UI
- **Automatic Detection**: Automatically detects the main content area on dashboard-style layouts
- **Manual Selection**: Fallback option to manually select the content area if automatic detection fails
- **Adjustable Padding**: Add padding to any edge of the capture region
- **Quality Settings**: Adjust frame rate (up to 30 fps) and scale factor
- **WebM Output**: Records to standard WebM format for easy sharing

## How It Works

1. The extension analyzes the page structure to identify the main content area
2. It captures the entire tab using Chrome's tabCapture API
3. It crops the captured video to only include the specified content region
4. The cropped video is saved as a WebM file

## Installation

1. Clone or download this repository
2. Open Chrome and navigate to `chrome://extensions/`
3. Enable "Developer mode" in the top right
4. Click "Load unpacked" and select the extension directory

## Usage

1. Navigate to a webpage with a dashboard-style layout (like Bitly, Google Analytics, etc.)
2. Click the extension icon to open the popup
3. Click "Detect Content Area" to automatically find the main content region
4. If automatic detection fails, click "Manually Select Area" and click on the content area
5. Adjust padding settings if needed
6. Configure quality settings (frame rate and scale factor)
7. Click "Start Recording" to begin
8. Click "Stop Recording" when finished
9. The recorded video will be downloaded automatically

## Settings

### Content Area Padding
Adjust the padding (in pixels) for each edge of the capture region:
- **Left**: Add space to the left of the content area
- **Right**: Add space to the right of the content area
- **Top**: Add space above the content area
- **Bottom**: Add space below the content area

### Quality Settings
- **Max Frame Rate**: Limit the recording frame rate (1-30 fps)
- **Scale Factor**: Reduce the resolution of the recording (25%, 50%, 75%, or 100%)

## Permissions

The extension requires the following permissions:
- `tabCapture`: To capture the visible tab
- `activeTab`: To interact with the currently active tab
- `scripting`: To inject content scripts
- `storage`: To save settings and content area selectors
- `downloads`: To save the recorded video files

## Technical Details

### Content Area Detection

The extension uses multiple strategies to detect the main content area:

1. **Common Selectors**: Checks for common CSS selectors used for main content areas
2. **Layout Analysis**: Analyzes the page layout to find the most likely content container
3. **Manual Selection**: Allows the user to manually click on the content area

### Recording Process

1. The background script captures the entire tab using `chrome.tabCapture`
2. The captured video stream is drawn to an offscreen canvas
3. Only the specified content region is drawn to the canvas
4. The canvas stream is recorded using the MediaRecorder API
5. The recorded chunks are combined into a WebM file and downloaded

## Limitations

- The extension works best on dashboard-style layouts with a clear main content area
- Some websites with complex or non-standard layouts may require manual selection
- Recording performance depends on the size of the content area and selected quality settings
- The extension does not capture audio (only video)

## Troubleshooting

### Content Area Not Detected

If automatic detection fails:
1. Try using the "Manually Select Area" option
2. Ensure the page has fully loaded before detecting
3. Some websites may not be compatible with automatic detection

### Recording Issues

If recording fails or produces poor quality:
1. Try reducing the scale factor or frame rate
2. Close other tabs and applications to free up system resources
3. Ensure the content area is properly detected before starting recording

## Development

The extension is built with standard web technologies:
- HTML, CSS, and JavaScript for the popup UI
- Chrome Extension APIs for tab capture and communication
- Canvas API for video cropping
- MediaRecorder API for video recording

## License

This project is open source and available under the MIT License.