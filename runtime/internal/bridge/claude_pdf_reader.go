package bridge

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/binary"
	"errors"
	"fmt"
	"os/exec"
	"strconv"
	"strings"
	"time"
)

const (
	claudePDFMaxDocumentBytes = 24 << 20
	claudePDFMaxPages         = 1000
	claudePDFMaxInfoBytes     = 64 << 10
	claudePDFMaxTextBytes     = 128 << 10
	claudePDFMaxPNGBytes      = 8 << 20
	claudePDFImageSide        = 1600
	claudePDFReadTimeout      = 12 * time.Second
)

// Only the first successful lookup is shared. A cancelled reader leaves the
// next request free to retry. Other documents and page rendering stay independent.
func (doc *claudePDF) pageCount(ctx context.Context) (int, error) {
	doc.mu.Lock()
	defer doc.mu.Unlock()
	if err := ctx.Err(); err != nil {
		return 0, err
	}
	if doc.pages != 0 {
		return doc.pages, nil
	}
	info, err := runClaudePoppler(ctx, doc.data, claudePDFMaxInfoBytes, "pdfinfo", "-enc", "UTF-8", "-")
	if err != nil {
		return 0, err
	}
	var pages int
	for _, line := range strings.Split(string(info), "\n") {
		if count, ok := strings.CutPrefix(line, "Pages:"); ok {
			pages, _ = strconv.Atoi(strings.TrimSpace(count))
		}
	}
	if pages < 1 {
		return 0, errors.New("Invalid PDF: Poppler did not report a valid page count.")
	}
	if pages > claudePDFMaxPages {
		return 0, fmt.Errorf("PDF exceeds the %d-page document limit.", claudePDFMaxPages)
	}
	doc.pages = pages
	return pages, nil
}

func (doc *claudePDF) read(ctx context.Context, page int, mode string) mcpToolResult {
	document := doc.data
	fail := func(message string) mcpToolResult {
		return mcpToolResult{IsError: true, Content: []map[string]any{{"type": "text", "text": message}}}
	}
	text := func(message string) mcpToolResult {
		return mcpToolResult{Content: []map[string]any{{"type": "text", "text": message}}}
	}
	switch mode {
	case "info":
		if page != 0 {
			return fail("Use page 0 for PDF info mode.")
		}
	case "text", "image":
		if page < 1 || page > claudePDFMaxPages {
			return fail(fmt.Sprintf("PDF page must be between 1 and %d for %s mode.", claudePDFMaxPages, mode))
		}
	default:
		return fail("PDF mode must be info, text, or image.")
	}
	if len(document) > claudePDFMaxDocumentBytes {
		return fail("PDF exceeds the 24 MiB document limit.")
	}
	if !bytes.HasPrefix(document, []byte("%PDF-")) {
		return fail("Invalid PDF: supply the original PDF bytes.")
	}

	ctx, cancel := context.WithTimeout(ctx, claudePDFReadTimeout)
	defer cancel()
	pages, err := doc.pageCount(ctx)
	if err != nil {
		return fail(err.Error())
	}
	if mode == "info" {
		return text(fmt.Sprintf("PDF page count: %d", pages))
	}
	if page > pages {
		return fail(fmt.Sprintf("PDF page %d is out of range; the document has %d pages.", page, pages))
	}

	pageArg := strconv.Itoa(page)
	label := fmt.Sprintf("PDF page %d of %d", page, pages)
	if mode == "text" {
		pageText, err := runClaudePoppler(ctx, document, claudePDFMaxTextBytes, "pdftotext", "-f", pageArg, "-l", pageArg, "-enc", "UTF-8", "-layout", "-nopgbrk", "-", "-")
		if err != nil {
			return fail(err.Error())
		}
		if len(bytes.TrimSpace(pageText)) == 0 {
			return text(label + " has no extractable text. Use image mode to view the page.")
		}
		return text(label + "\n\n" + strings.ToValidUTF8(string(pageText), "\uFFFD"))
	}

	png, err := runClaudePoppler(ctx, document, claudePDFMaxPNGBytes, "pdftoppm", "-f", pageArg, "-l", pageArg, "-singlefile", "-scale-to", strconv.Itoa(claudePDFImageSide), "-png", "-")
	if err != nil {
		return fail(err.Error())
	}
	if len(png) < 24 || string(png[:16]) != "\x89PNG\r\n\x1a\n\x00\x00\x00\x0dIHDR" {
		return fail("Poppler did not produce a PNG for the requested PDF page.")
	}
	width, height := binary.BigEndian.Uint32(png[16:20]), binary.BigEndian.Uint32(png[20:24])
	if width == 0 || height == 0 || width > claudePDFImageSide || height > claudePDFImageSide {
		return fail("Rendered PDF page dimensions fall outside the 1600-pixel limit.")
	}
	return mcpToolResult{Content: []map[string]any{
		{"type": "text", "text": label},
		{"type": "image", "data": base64.StdEncoding.EncodeToString(png), "mimeType": "image/png"},
	}}
}

// Poppler reads the original from stdin and writes the result to stdout, with
// fixed options derived only from the selected page and mode. Diagnostics stay local.
func runClaudePoppler(ctx context.Context, document []byte, limit int, tool string, args ...string) ([]byte, error) {
	cmdCtx, cancel := context.WithCancel(ctx)
	defer cancel()
	out := &claudePDFOutput{limit: limit, cancel: cancel}
	cmd := exec.CommandContext(cmdCtx, tool, args...)
	cmd.Env = []string{"LC_ALL=C"}
	cmd.Stdin = bytes.NewReader(document)
	cmd.Stdout = out
	cmd.WaitDelay = 250 * time.Millisecond
	err := cmd.Run()
	if out.exceeded {
		return nil, fmt.Errorf("PDF output exceeds the %d KiB limit for %s.", limit>>10, tool)
	}
	switch ctx.Err() {
	case context.DeadlineExceeded:
		return nil, errors.New("PDF read timed out.")
	case context.Canceled:
		return nil, errors.New("PDF read was canceled.")
	}
	if err != nil {
		var exit *exec.ExitError
		if !errors.As(err, &exit) || exit.ExitCode() == 126 || exit.ExitCode() == 127 {
			return nil, fmt.Errorf("Poppler dependency %s is unavailable. Install poppler-utils on Linux or poppler on macOS in the Runtime environment.", tool)
		}
		return nil, fmt.Errorf("Poppler %s could not read the PDF. Supply a valid, readable PDF without password protection.", tool)
	}
	return out.buf.Bytes(), nil
}

type claudePDFOutput struct {
	buf      bytes.Buffer
	limit    int
	cancel   context.CancelFunc
	exceeded bool
}

func (out *claudePDFOutput) Write(p []byte) (int, error) {
	remaining := out.limit - out.buf.Len()
	if len(p) > remaining {
		out.exceeded = true
		out.cancel()
		return 0, errors.New("PDF output limit reached")
	}
	return out.buf.Write(p)
}
