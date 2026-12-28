<?php

declare(strict_types=1);

// Generated from the API definition. Do not edit.

namespace Padosoft\OpenApi\Tests\Fixtures\Generated\Books\LendBook;

use Padosoft\OpenApi\Data\Data;

final readonly class LendBookInput implements Data
{
    public function __construct(
        public LendBookParams $params,
        public LendBookHeaders $headers,
        public LendBookBody $body,
    ) {}
}
