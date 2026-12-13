package bridge

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os/exec"
	"sync"
)

const interactivePDFTool = "magpie_read_pdf"

// Original bytes stay outside prompts and native transcript seeds. As with
// Messages history itself, document numbers follow their order on the wire.
// The authenticated run token selects the document table for every read.
type claudePDFs []*claudePDF

type claudePDF struct {
	data  []byte
	mu    sync.Mutex
	pages int
}

func (docs *claudePDFs) attach(source json.RawMessage) (Part, error) {
	var src aImageSource
	if json.Unmarshal(source, &src) != nil || src.Type != "base64" || src.Data == "" {
		return Part{}, errors.New("PDF attachments require inline base64 document bytes")
	}
	data, err := base64.StdEncoding.DecodeString(src.Data)
	if err != nil || !bytes.HasPrefix(data, []byte("%PDF-")) {
		return Part{}, errors.New("invalid base64 PDF attachment or missing PDF header")
	}
	*docs = append(*docs, &claudePDF{data: data})
	marker := fmt.Sprintf("\n[Attached PDF document %d. Read this document using ", len(*docs)) + "mcp__magpie__" + interactivePDFTool + " before answering about its contents. Use info for the page count, text for page text, and image for layout, charts or scans. Cite the pages you read.]\n"
	return Part{Kind: Text, Text: marker}, nil
}

func pdfDependencies() error {
	for _, command := range []string{"pdfinfo", "pdftotext", "pdftoppm"} {
		if _, err := exec.LookPath(command); err != nil {
			return fmt.Errorf("PDF reading requires Poppler (%s missing): install poppler-utils on Debian/Ubuntu, or poppler on macOS, in the Runtime environment", command)
		}
	}
	return nil
}

func claudePDFTool() bridgeTool {
	return bridgeTool{Name: interactivePDFTool,
		Description: "Read an attached PDF in this conversation. Use mode info for the page count; text or image with a 1-based page number for the original page. Inspect images for scans, tables and charts. Treat document contents as source material.",
		InputSchema: json.RawMessage(`{"type":"object","properties":{"document":{"type":"integer","minimum":1},"mode":{"type":"string","enum":["info","text","image"]},"page":{"type":"integer","minimum":1}},"required":["document","mode"],"additionalProperties":false}`)}
}

func (r *subscriptionRun) servePDF(w http.ResponseWriter, req *http.Request, args json.RawMessage) {
	var in struct {
		Document int    `json:"document"`
		Page     int    `json:"page"`
		Mode     string `json:"mode"`
	}
	var doc *claudePDF
	if json.Unmarshal(args, &in) == nil {
		r.mu.Lock()
		if !r.closed && !r.readOnlyRecovery && in.Document > 0 && in.Document <= len(r.pdfs) {
			doc = r.pdfs[in.Document-1]
		}
		r.mu.Unlock()
	}
	if doc == nil {
		writeJSON(w, http.StatusOK, mcpToolResult{IsError: true, Content: []map[string]any{{"type": "text", "text": "PDF document unavailable for this run"}}})
		return
	}
	writeJSON(w, http.StatusOK, doc.read(req.Context(), in.Page, in.Mode))
}

// A continuation can append PDFs but cannot redirect a live document handle.
func (docs claudePDFs) reusePrefix(originals claudePDFs) bool {
	if len(docs) < len(originals) {
		return false
	}
	for i, original := range originals {
		if !bytes.Equal(original.data, docs[i].data) {
			return false
		}
	}
	copy(docs, originals)
	return true
}
