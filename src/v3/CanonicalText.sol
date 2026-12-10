// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

library CanonicalText {
    function decimal(uint256 n) internal pure returns (string memory) {
        if (n == 0) return "0";
        uint256 count;
        for (uint256 x = n; x != 0; x /= 10) {
            ++count;
        }
        bytes memory b = new bytes(count);
        while (count != 0) {
            b[--count] = bytes1(uint8(48 + n % 10));
            n /= 10;
        }
        return string(b);
    }

    function hexLower(bytes memory value) internal pure returns (string memory) {
        bytes memory b = new bytes(2 + value.length * 2);
        b[0] = "0";
        b[1] = "x";
        bytes16 alphabet = "0123456789abcdef";
        for (uint256 i; i < value.length; ++i) {
            b[2 + i * 2] = alphabet[uint8(value[i]) >> 4];
            b[3 + i * 2] = alphabet[uint8(value[i]) & 15];
        }
        return string(b);
    }

    function safe(string calldata value, uint256 maxLength) internal pure returns (bool) {
        bytes calldata b = bytes(value);
        if (b.length == 0 || b.length > maxLength) return false;
        for (uint256 i; i < b.length; ++i) {
            uint8 c = uint8(b[i]);
            if (c < 32 || c > 126 || c == 34 || c == 92) return false;
        }
        return true;
    }

    function less(string memory a, string memory b) internal pure returns (bool) {
        bytes memory x = bytes(a);
        bytes memory y = bytes(b);
        uint256 n = x.length < y.length ? x.length : y.length;
        for (uint256 i; i < n; ++i) {
            if (x[i] != y[i]) return x[i] < y[i];
        }
        return x.length < y.length;
    }
}
