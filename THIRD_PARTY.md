# Third-party components

PocketFlow keeps its browser dependencies local so PDF processing and OCR work without a CDN. The upstream license files are included alongside the components.

| Component | Purpose | Notices |
| --- | --- | --- |
| golang.org/x/net v0.48.0 | WebDAV and XML | [License](vendor/golang.org/x/net/LICENSE) |
| go-qrcode | QR code encoding | [MIT](vendor/github.com/skip2/go-qrcode/LICENSE) |
| PDF.js 6.5.438 | PDF parsing and rendering | [Apache 2.0](web/pdf/PDFJS-LICENSE), [CMaps](web/pdf/cmaps/LICENSE), [ICC profiles](web/pdf/iccs/LICENSE), [WASM decoders](web/pdf/wasm/) |
| Foxit and Liberation fonts | Standard PDF fonts | [Foxit](web/pdf/standard_fonts/LICENSE_FOXIT), [Liberation](web/pdf/standard_fonts/LICENSE_LIBERATION) |
| fflate 0.8.2 | ZIP processing | [MIT](web/pdf/FFLATE-LICENSE) |
| tesseract.js-core 7.0.0 and tessdata_fast 4.1.0 | English and Russian OCR | [Engine](web/pdf/ocr/TESSERACT-LICENSE), [models](web/pdf/ocr/TESSDATA-LICENSE), [sources, checksums and notices](web/pdf/ocr/THIRD-PARTY-NOTICES.txt) |

Go revision pins are recorded in [go.mod](go.mod) and [vendor/modules.txt](vendor/modules.txt). The [certs directory](internal/catalog/certs/) contains the public ISRG Root X1 and DigiCert Global Root G2 certificates for catalog TLS connections.

The [build script](build/device) links against the InkView library for the PocketBook 6.8 B288 SDK. It does not package the SDK library in the application. PocketBook and InkPad are names of their respective owner.
