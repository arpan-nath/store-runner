package com.storerunner;

import static org.hamcrest.Matchers.contains;
import static org.hamcrest.Matchers.nullValue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.storerunner.domain.StaffRole;
import com.storerunner.support.IntegrationTest;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.RequestPostProcessor;

/** Lookup exact code-barres / SKU (§4.12). */
class ProductLookupTest extends IntegrationTest {

    private ResultActions lookup(long store, String code) throws Exception {
        return lookup(store, code, request -> request);
    }

    private ResultActions lookup(long store, String code, RequestPostProcessor auth) throws Exception {
        return mvc.perform(
                get("/api/v1/products/lookup").param("storeId", "" + store).param("code", code).with(auth));
    }

    private void expectError(ResultActions result, int httpStatus, String code) throws Exception {
        result.andExpect(status().is(httpStatus))
                .andExpect(jsonPath("$.length()").value(3))
                .andExpect(jsonPath("$.code").value(code));
    }

    private void variantSku(long variantId, String sku) {
        jdbc.update("UPDATE product_variants SET variant_sku = ? WHERE id = ?", sku, variantId);
    }

    private void productSku(long id, String sku) {
        jdbc.update("UPDATE products SET sku = ? WHERE id = ?", sku, id);
    }

    @Test
    void variantSkuReturnsTheWholeProductAndTheMatchedVariant() throws Exception {
        long ten = newVariant(productId, "10", "Noir", 0, false);
        long white = newVariant(productId, "8", "Blanc", 1, true);
        variantSku(alternative, "AM90-85-BLK");

        lookup(storeId, "AM90-85-BLK")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(2))
                .andExpect(jsonPath("$.matchedVariantId").value(alternative))
                .andExpect(jsonPath("$.product.length()").value(9))
                .andExpect(jsonPath("$.product.id").value(productId))
                .andExpect(jsonPath("$.product.storeId").value(storeId))
                // Variantes en rupture comprises, en ordre naturel (8 < 8.5 < 10).
                .andExpect(jsonPath("$.product.variants[*].id",
                        contains((int) white, (int) requested, (int) alternative, (int) ten)));
    }

    @Test
    void productSkuMatchesWithoutVariant() throws Exception {
        productSku(productId, "AM90");

        lookup(storeId, "AM90")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(2))
                .andExpect(jsonPath("$.matchedVariantId").value(nullValue()))
                .andExpect(jsonPath("$.product.id").value(productId))
                .andExpect(jsonPath("$.product.variants[*].id", contains((int) requested, (int) alternative)));
    }

    @Test
    void productWithoutVariantIsFound() throws Exception {
        productSku(newProduct(storeId, "Samba", "Adidas", "chaussures"), "SAMBA");
        lookup(storeId, "SAMBA").andExpect(status().isOk()).andExpect(jsonPath("$.product.variants").isEmpty());
    }

    @Test
    void caseAndSurroundingSpacesAreIgnored() throws Exception {
        productSku(productId, "Am90");
        variantSku(requested, "Am90-8-Blk");

        lookup(storeId, "  aM90-8-bLK \t").andExpect(status().isOk())
                .andExpect(jsonPath("$.matchedVariantId").value(requested));
        lookup(storeId, " AM90 ").andExpect(status().isOk())
                .andExpect(jsonPath("$.product.id").value(productId))
                .andExpect(jsonPath("$.matchedVariantId").value(nullValue()));
    }

    @Test
    void variantSkuTakesPrecedenceOverProductSku() throws Exception {
        long other = newProduct(storeId, "Samba", "Adidas", "chaussures");
        productSku(other, "0123456789");
        variantSku(requested, "0123456789");

        lookup(storeId, "0123456789").andExpect(status().isOk())
                .andExpect(jsonPath("$.product.id").value(productId))
                .andExpect(jsonPath("$.matchedVariantId").value(requested));
    }

    /** variant_sku n'est unique que par produit : un doublon dans le magasin ne doit pas provoquer de 500. */
    @Test
    void duplicatedVariantSkuResolvesToTheOldestVariant() throws Exception {
        long other = newVariant(newProduct(storeId, "Samba", "Adidas", "chaussures"), "8", "Noir", 1, true);
        variantSku(requested, "DOUBLON");
        variantSku(other, "DOUBLON");

        lookup(storeId, "DOUBLON").andExpect(status().isOk())
                .andExpect(jsonPath("$.matchedVariantId").value(requested));
    }

    @Test
    void otherStoresAreInvisible() throws Exception {
        long otherStore = newStore();
        long otherProduct = newProduct(otherStore, "Air Max 90", "Nike", "chaussures");
        long otherVariant = newVariant(otherProduct, "8", "Noir", 1, true);
        RequestPostProcessor other = as(token(otherStore, StaffRole.MANAGER));
        productSku(productId, "AM90");
        variantSku(requested, "AM90-8");

        expectError(lookup(otherStore, "AM90", other), 404, "PRODUCT_NOT_FOUND");
        expectError(lookup(otherStore, "AM90-8", other), 404, "PRODUCT_NOT_FOUND");

        productSku(otherProduct, "AM90");
        variantSku(otherVariant, "AM90-8");
        lookup(otherStore, "AM90-8", other).andExpect(jsonPath("$.matchedVariantId").value(otherVariant));
        lookup(otherStore, "AM90", other).andExpect(jsonPath("$.product.id").value(otherProduct));
        lookup(storeId, "AM90-8").andExpect(jsonPath("$.matchedVariantId").value(requested));
    }

    @ParameterizedTest
    @ValueSource(strings = {"AM9", "M90", "AM90-", "AM%", "AM__", "INCONNU"})
    void onlyExactCodesMatch(String code) throws Exception {
        productSku(productId, "AM90");
        expectError(lookup(storeId, code), 404, "PRODUCT_NOT_FOUND");
    }

    @Test
    void errors() throws Exception {
        expectError(lookup(999999999, "AM90"), 404, "STORE_NOT_FOUND");
        expectError(lookup(storeId, ""), 400, "VALIDATION_ERROR");
        expectError(lookup(storeId, "   "), 400, "VALIDATION_ERROR");
        expectError(mvc.perform(get("/api/v1/products/lookup?storeId=" + storeId)), 400, "VALIDATION_ERROR");
        expectError(mvc.perform(get("/api/v1/products/lookup?code=AM90")), 400, "VALIDATION_ERROR");
        expectError(mvc.perform(get("/api/v1/products/lookup?storeId=abc&code=AM90")), 400, "VALIDATION_ERROR");
    }
}
