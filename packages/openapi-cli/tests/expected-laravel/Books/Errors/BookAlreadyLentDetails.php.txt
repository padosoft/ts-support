<?php

declare(strict_types=1);

// Generated from the API definition. Do not edit.

namespace Padosoft\OpenApi\Tests\Fixtures\Generated\Books\Errors;

use Padosoft\OpenApi\Data\Data;
use Padosoft\OpenApi\Data\Wire;

final readonly class BookAlreadyLentDetails implements Data
{
    public function __construct(
        #[Wire('due_on')]
        public string $dueOn,
    ) {}
}
