# helio-custom-icons

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Changed

- The tool is now a static web page that can be hosted on any web server. Customers no longer need to check out this repository.
- Icons and settings are saved in the browser and the extension is built there. The page sends no data to any server.
- The extension version can be set on the page. The description in HELIO is now "Custom icons for …".

### Removed

- Local server (`npm run ui`), command line setup and build, `company.config.json`, `src/svg` and Storybook.
