package com.storerunner.domain;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.stream.Stream;
import org.junit.jupiter.api.Test;

class SizeComparatorTest {

    @Test
    void sortsNumericSizesByValue() {
        assertThat(Stream.of("10", "8.5", "8", "7.5", "10.5", "6").sorted(SizeComparator.INSTANCE))
                .containsExactly("6", "7.5", "8", "8.5", "10", "10.5");
    }

    @Test
    void sortsNumericThenClothingThenOthers() {
        assertThat(Stream.of("Unique", "XL", "10", "S", "L", "8", "M", "XS", "XXL", "Ajustable")
                        .sorted(SizeComparator.INSTANCE))
                .containsExactly("8", "10", "XS", "S", "M", "L", "XL", "XXL", "Ajustable", "Unique");
    }
}
