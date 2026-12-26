package com.storerunner.error;

import java.time.Clock;
import java.util.stream.Collectors;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.TypeMismatchException;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatusCode;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.MissingServletRequestParameterException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.context.request.WebRequest;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;
import org.springframework.web.servlet.mvc.method.annotation.ResponseEntityExceptionHandler;

/**
 * Traduit toute exception au format {@code {code, message, timestamp}}.
 * Les erreurs HTTP du framework hors catalogue (route inconnue, 405, 415...) gardent leur
 * statut d'origine avec le code {@code VALIDATION_ERROR}.
 */
@RestControllerAdvice
public class GlobalExceptionHandler extends ResponseEntityExceptionHandler {

    private static final Logger log = LoggerFactory.getLogger(GlobalExceptionHandler.class);

    private final Clock clock;

    public GlobalExceptionHandler(Clock clock) {
        this.clock = clock;
    }

    @ExceptionHandler(ApiException.class)
    ResponseEntity<Object> handleApi(ApiException ex) {
        return ResponseEntity.status(ex.code().status()).body(body(ex.code(), ex.getMessage()));
    }

    @ExceptionHandler(Exception.class)
    ResponseEntity<Object> handleUnexpected(Exception ex) {
        log.error("Erreur non prévue", ex);
        return ResponseEntity.internalServerError().body(body(ErrorCode.INTERNAL_ERROR, "Erreur interne."));
    }

    @Override
    protected ResponseEntity<Object> handleExceptionInternal(
            Exception ex, Object ignored, HttpHeaders headers, HttpStatusCode status, WebRequest request) {
        if (status.is5xxServerError()) {
            return handleUnexpected(ex);
        }
        return ResponseEntity.status(status).headers(headers).body(body(ErrorCode.VALIDATION_ERROR, describe(ex)));
    }

    private static String describe(Exception ex) {
        return switch (ex) {
            case MethodArgumentNotValidException e -> e.getBindingResult().getFieldErrors().stream()
                    .map(field -> field.getField() + " : " + field.getDefaultMessage())
                    .sorted()
                    .collect(Collectors.joining(" ; "));
            case MissingServletRequestParameterException e -> "Paramètre requis : " + e.getParameterName() + ".";
            case MethodArgumentTypeMismatchException e -> "Valeur invalide pour " + e.getName() + ".";
            case TypeMismatchException e -> "Valeur de paramètre invalide.";
            case HttpMessageNotReadableException e -> "Corps JSON absent ou invalide.";
            default -> "Requête invalide.";
        };
    }

    private ErrorResponse body(ErrorCode code, String message) {
        return new ErrorResponse(code.name(), message, clock.instant());
    }
}
