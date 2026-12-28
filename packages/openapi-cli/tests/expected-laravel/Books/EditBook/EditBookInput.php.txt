<?php

declare(strict_types=1);

// Generated from the API definition. Do not edit.

namespace Padosoft\OpenApi\Tests\Fixtures\Generated\Books\EditBook;

use Padosoft\OpenApi\Data\Data;

final readonly class EditBookInput implements Data
{
    public function __construct(
        public EditBookParams $params,
        public EditBookBody $body,
    ) {}
}
