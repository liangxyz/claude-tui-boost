package bridge

import (
	"errors"
	"fmt"
	"log"
	"net/http"
	"strings"
)

// toolHandoffScope binds live callbacks to their originating request.
// Auxiliary runs can keep this scope while using a transient native session.
type toolHandoffScope struct {
	owner        string
	outerSession string
}

func (s *toolHandoffScope) matches(run *subscriptionRun) bool {
	if run == nil {
		return false
	}
	if s == nil {
		return true
	}
	if s.owner != run.owner {
		return false
	}
	if run.handoffScope != nil {
		return *s == *run.handoffScope
	}
	return s.outerSession == run.outerSession
}

type preparedInteractiveRequest struct {
	request          *Request
	readOnlyOptIn    int
	explicitReadOnly bool
}

func prepareInteractiveRequest(body []byte, headers http.Header, model string) (preparedInteractiveRequest, int, error) {
	req, err := parseAnthropic(body)
	if err != nil {
		return preparedInteractiveRequest{}, http.StatusBadRequest, err
	}
	req.Model = model
	if err := validateInteractiveOutboundCredentials(body, headers); err != nil {
		return preparedInteractiveRequest{}, http.StatusBadRequest, err
	}
	for _, tool := range req.Tools {
		if tool.Name == interactivePDFTool {
			return preparedInteractiveRequest{}, http.StatusBadRequest, fmt.Errorf("tool name %q is reserved for the PDF reader", tool.Name)
		}
	}
	if claudeDesktopCompaction(req) {
		req = claudeDesktopCompactionRequest(req)
	}
	if err := validateInteractiveRequest(req); err != nil {
		return preparedInteractiveRequest{}, http.StatusConflict, err
	}
	if len(req.Safeguards) > 0 {
		req.SafeguardBeta = "dangerous-tool-use-2026-09-03"
		for _, beta := range strings.Split(headers.Get("anthropic-beta"), ",") {
			if beta = strings.TrimSpace(beta); strings.HasPrefix(beta, "dangerous-tool-use-") {
				req.SafeguardBeta = beta
				break
			}
		}
	}
	optIn := interactiveReadOnlyOptInIndex(req)
	// A recovery candidate validates its choice if it falls back to ordinary routing.
	if optIn < 0 {
		if status, err := validateOrdinaryInteractiveInputs(req); err != nil {
			return preparedInteractiveRequest{}, status, err
		}
	}
	return preparedInteractiveRequest{request: req, readOnlyOptIn: optIn}, http.StatusOK, nil
}

// Run PDF preflight only for paths that can actually offer the reader.
// A recovery candidate falling back to ordinary routing is checked here too.
func validateOrdinaryInteractiveInputs(req *Request) (int, error) {
	if status, err := validateNamedInteractiveToolChoice(req); err != nil {
		return status, err
	}
	if len(req.pdfs) > 0 && !claudeDesktopSuggestion(req) && (!claudeDesktopCompaction(req) || claudeHistoryImportEnabled()) {
		if err := pdfDependencies(); err != nil {
			return http.StatusServiceUnavailable, err
		}
	}
	return http.StatusOK, nil
}

func validateNamedInteractiveToolChoice(req *Request) (int, error) {
	name, fixed := strings.CutPrefix(req.ToolChoice, "name:")
	if !fixed || claudeDesktopSuggestion(req) {
		return http.StatusOK, nil
	}
	if name == "" {
		return http.StatusBadRequest, errors.New("Claude interactive tool_choice requires a non-empty tool name")
	}
	if len(toolChoiceTools(req)) > 0 || (req.WebSearch && canSearch() && searchTool(req.Tools).Name == name) {
		return http.StatusOK, nil
	}
	if len(name) <= 64 {
		return http.StatusBadRequest, fmt.Errorf("Claude interactive tool_choice names an unavailable tool: %q", name)
	}
	return http.StatusBadRequest, errors.New("Claude interactive tool_choice must name an available tool")
}

// The caller releases the outer turn for a qualified recovery request.
func (b *subscriptionBridge) claimExplicitReadOnlyRecovery(owner, outerSession string, prepared *preparedInteractiveRequest) (int, error) {
	if prepared.readOnlyOptIn < 0 {
		return http.StatusOK, nil
	}
	if outerSession == "" {
		return validateOrdinaryInteractiveInputs(prepared.request)
	}
	model := prepared.request.Model
	eligible, err := b.explicitReadOnlyRecoveryEligible(owner, outerSession, model)
	if err != nil {
		return http.StatusConflict, err
	}
	if !eligible {
		return validateOrdinaryInteractiveInputs(prepared.request)
	}
	if !b.claimInteractiveOuterTurn(owner, outerSession) {
		return http.StatusConflict, errors.New("Claude interactive recovery already in flight")
	}
	eligible, err = b.explicitReadOnlyRecoveryEligible(owner, outerSession, model)
	if err != nil || !eligible {
		b.releaseInteractiveOuterTurn(owner, outerSession)
		if err != nil {
			return http.StatusConflict, err
		}
		return validateOrdinaryInteractiveInputs(prepared.request)
	}
	prepared.explicitReadOnly = true
	prepared.request = interactiveSanitizeReadOnly(prepared.request)
	return http.StatusOK, nil
}

func (b *subscriptionBridge) explicitReadOnlyRecoveryEligible(owner, outerSession, model string) (bool, error) {
	saved, ok, err := b.loadInteractiveSession(owner, outerSession)
	return ok && saved.Dirty && (saved.Model == "" || saved.Model == model), err
}

// The caller holds the outer turn while releasing an abandoned parked owner.
func (b *subscriptionBridge) releaseAbandonedRecoveryOwner(owner, outerSession, model string) error {
	old := b.interactiveOuterOwner(owner, outerSession)
	if old == nil {
		return nil
	}
	old.mu.Lock()
	parked := old.interactive && old.abandonedByClient && !old.closed && !old.resuming && old.segment == nil &&
		old.owner == owner && old.model == model && !old.parkedAt.IsZero() &&
		len(old.pending) == 0 && len(old.early) == 0 && len(old.late) == 0
	old.mu.Unlock()
	if !parked {
		return errors.New("Claude interactive recovery refused: original tool callbacks are still active")
	}
	log.Print("Claude interactive explicit read-only recovery replacing an abandoned parked PTY")
	old.abort()
	return nil
}
