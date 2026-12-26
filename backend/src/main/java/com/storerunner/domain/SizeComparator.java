package com.storerunner.domain;

import java.math.BigDecimal;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import java.util.regex.Pattern;

/** Ordre naturel des tailles : pointures numériques, puis tailles vêtement, puis le reste (alphabétique). */
public final class SizeComparator implements Comparator<String> {

    public static final SizeComparator INSTANCE = new SizeComparator();

    /** Tri d'affichage des variantes : taille, puis couleur. */
    public static final Comparator<ProductVariant> BY_SIZE_THEN_COLOR = Comparator
            .comparing(ProductVariant::getSize, INSTANCE)
            .thenComparing(ProductVariant::getColor, String.CASE_INSENSITIVE_ORDER)
            .thenComparing(ProductVariant::getId);

    private static final Pattern NUMBER = Pattern.compile("\\d+(\\.\\d+)?");
    private static final List<String> CLOTHING =
            List.of("XXXS", "XXS", "XS", "S", "M", "L", "XL", "XXL", "XXXL");

    private SizeComparator() {}

    @Override
    public int compare(String left, String right) {
        int byGroup = Integer.compare(group(left), group(right));
        if (byGroup != 0) {
            return byGroup;
        }
        return switch (group(left)) {
            case 0 -> new BigDecimal(left.strip()).compareTo(new BigDecimal(right.strip()));
            case 1 -> Integer.compare(clothingRank(left), clothingRank(right));
            default -> String.CASE_INSENSITIVE_ORDER.compare(left, right);
        };
    }

    private static int group(String size) {
        if (NUMBER.matcher(size.strip()).matches()) {
            return 0;
        }
        return clothingRank(size) >= 0 ? 1 : 2;
    }

    private static int clothingRank(String size) {
        return CLOTHING.indexOf(size.strip().toUpperCase(Locale.ROOT));
    }
}
